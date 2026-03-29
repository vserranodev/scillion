# Voliro Agent Backend — Architecture & LangGraph Deep Guide

This document explains how the backend works, how LangGraph orchestrates everything under the hood, and every decision you need to make when building it. Read this before writing any backend code.

THIS DOCUMENT IS WRITTEN USING TYPEDDICT AS THE STATE DICTIONARY
ALTHOUGH IT IS BETTER TO USE PYDANTIC AS THE DICT AND THEN GETTING
THE ATTRIBUTES DIRECTLY WITH state.attr_name
OR EVEN WITH .model_dumps()
---

## Table of Contents

1. [How LangGraph Actually Works](#1-how-langgraph-actually-works)
2. [State: The Backbone of Everything](#2-state-the-backbone-of-everything)
3. [Nodes: Where Work Happens](#3-nodes-where-work-happens)
4. [Edges: How Decisions Flow](#4-edges-how-decisions-flow)
5. [Checkpointing & Persistence](#5-checkpointing--persistence)
6. [Human-in-the-Loop](#6-human-in-the-loop)
7. [Tool Layer Architecture](#7-tool-layer-architecture)


---

## 1. How LangGraph Actually Works

LangGraph is a state machine library built on top of LangChain. Forget everything you know about LangChain's chains and agents — LangGraph replaces all of that with a single idea: **a directed graph where nodes transform state and edges decide what runs next.**

### The execution model

When you invoke a LangGraph graph, this is what happens internally:

```
1. You pass an initial state dict to graph.invoke(state)
2. LangGraph looks at the entry point node
3. It runs that node, which returns a partial state update
4. LangGraph MERGES the partial update into the full state
5. It looks at the outgoing edges from that node
6. If there's a conditional edge, it calls the routing function
   with the current state to decide which node is next
7. If there's a normal edge, it just follows it
8. It runs the next node with the full (updated) state
9. Repeat until it hits END
10. It returns the final state
```

This is fundamentally different from a chain. A chain passes output → input → output linearly. A graph has the **full state available at every node**, and any node can read or write any field. This is what makes branching, looping, and complex workflows possible.

### The merge mechanism

This is the most important thing to understand. When a node returns `{"bug_title": "Login crash"}`, LangGraph doesn't replace the entire state. It **merges** that partial dict into the existing state. Every field you don't return stays unchanged.

```python
# State before node runs:
{
    "slack_thread_url": "https://...",
    "thread_messages": [...],
    "bug_title": None,
    "severity": None,
}

# Node returns:
{"bug_title": "Login crash", "severity": "high"}

# State after merge:
{
    "slack_thread_url": "https://...",      # Unchanged
    "thread_messages": [...],                # Unchanged
    "bug_title": "Login crash",              # Updated
    "severity": "high",                      # Updated
}
```

For lists, the default behavior is **replacement**, not append. If you want to append to a list (like a message history), you use an `Annotated` type with a reducer:

```python
from typing import Annotated, TypedDict
from operator import add

class ConversationState(TypedDict):
    messages: Annotated[list[dict], add]  # add = append, not replace
    current_topic: str                     # replace (default)
```

Now when a node returns `{"messages": [new_msg]}`, it gets **appended** to the existing list instead of replacing it. This is critical for chat-style workflows.

### Graph compilation

When you call `graph.compile()`, LangGraph validates the graph structure — it checks that all edges point to real nodes, that the entry point exists, and that the graph is reachable. The compiled graph is an immutable, callable object. You can invoke it, stream it, or pass it to a server.

```python
# Compilation happens once at startup
compiled_graph = graph.compile()

# Then invoke it many times with different inputs
result_a = compiled_graph.invoke({"input": "..."})
result_b = compiled_graph.invoke({"input": "..."})
```


---

## 2. State: The Backbone of Everything

State is not just a convenience — it's the contract between all nodes. Every node reads from the same state and writes back to it. If you get the state design wrong, every node becomes harder to write.

### Design principles

**Flat over nested.** Don't create deeply nested structures. Every field should be accessible as `state["field_name"]`.

```python
# Good — flat, easy to access
class NdaReviewState(TypedDict):
    document_text: str
    clause_list: list[dict]
    risk_flags: list[str]
    overall_risk_level: str
    reviewer_notes: str

# Bad — nested, every node has to dig
class NdaReviewState(TypedDict):
    document: dict          # {"text": ..., "metadata": {...}}
    analysis: dict          # {"clauses": [...], "risks": [...]}
    output: dict            # {"level": ..., "notes": ...}
```

**Separate inputs, intermediates, and outputs.** Group your state fields mentally (or with comments) into three sections:

```python
class TaskDelegationState(TypedDict):
    # --- Inputs (set once by the caller, never modified) ---
    task_description: str
    delegator_id: str
    deadline: str

    # --- Intermediates (built up across nodes) ---
    parsed_task: dict
    candidate_assignees: list[dict]
    selected_assignee: dict
    wrike_folder_id: str

    # --- Outputs (the final result) ---
    created_task: Optional[dict]
    notification_sent: bool
    response_message: str
```

**Every field has a default or is Optional.** Nodes run at different stages — early nodes won't have access to fields that later nodes produce. Use `Optional` or provide defaults in your initial state.

```python
# When invoking the graph, provide the full initial state
initial_state: TaskDelegationState = {
    "task_description": "Review the Q3 financials",
    "delegator_id": "florian",
    "deadline": "2026-04-01",
    # Intermediates start empty
    "parsed_task": {},
    "candidate_assignees": [],
    "selected_assignee": {},
    "wrike_folder_id": "",
    # Outputs start empty
    "created_task": None,
    "notification_sent": False,
    "response_message": "",
}
```

### When to use reducers (Annotated types)

Use a reducer only when multiple nodes need to **add** to the same field rather than replace it. The most common case is message lists:

```python
from typing import Annotated
from operator import add

class ChatState(TypedDict):
    messages: Annotated[list[dict], add]      # Append semantics
    tool_calls: Annotated[list[dict], add]    # Append semantics
    final_answer: str                          # Replace semantics (default)
```

Don't use reducers for fields that get set once. Reducers add complexity — use them only when the semantics genuinely require appending.


---

## 3. Nodes: Where Work Happens

A node is a regular Python function. It takes the full state, does something, and returns a partial state update.

### Node categories

In practice, nodes fall into four categories:

**1. LLM nodes** — call a language model to reason, extract, classify, or generate.

```python
def clause_extraction(state: NdaReviewState) -> dict:
    """Extract individual clauses from the NDA document text."""
    model = get_model("extraction")
    prompt = f"""Extract all contractual clauses from this NDA.
    Return them as a JSON list with fields: clause_type, text, section_number.

    Document:
    {state["document_text"]}
    """
    response = model.invoke(prompt)
    clause_list = parse_clauses(response)
    return {"clause_list": clause_list}
```

**2. Tool nodes** — call an external system through a tool function.

```python
def task_creation(state: BugReportState) -> dict:
    """Create the bug report task in Wrike."""
    task = wrike.create_task(
        folder_id=state["target_folder_id"],
        title=state["bug_title"],
        description=state["bug_description"],
        assignee_ids=[state["assignee_id"]],
    )
    return {
        "created_task": asdict(task) if task else None,
        "response_message": f"Created {task.permalink}" if task else "Task creation failed.",
    }
```

**3. Logic nodes** — pure Python, no LLM, no tools. Transform, filter, or reshape data.

```python
def risk_assessment(state: NdaReviewState) -> dict:
    """Determine overall risk level from individual clause risks."""
    high_risk_count = sum(1 for flag in state["risk_flags"] if flag.startswith("HIGH"))
    if high_risk_count >= 3:
        level = "critical"
    elif high_risk_count >= 1:
        level = "elevated"
    else:
        level = "standard"
    return {"overall_risk_level": level}
```

**4. Side-effect nodes** — send notifications, log events, post messages. They still return state updates (usually just a confirmation flag).

```python
def slack_notification(state: BugReportState) -> dict:
    """Notify the reporter in Slack that their bug was filed."""
    success = slack.post_message(
        channel=state["reporter_slack_channel"],
        text=f"Your bug report has been filed: {state['created_task']['permalink']}",
    )
    return {"notification_sent": success}
```

### Node rules

1. **One responsibility per node.** If a node calls an LLM AND a tool, split it into two nodes.
2. **Nodes are stateless.** They don't store anything between invocations. All data flows through state.
3. **Nodes never catch-all.** No `try/except Exception`. Handle specific errors from tools, let unexpected errors surface.
4. **Nodes return dicts, not State objects.** Always return a plain `dict` with only the fields you're updating.


---

## 4. Edges: How Decisions Flow

Edges connect nodes. There are three types.

### Normal edges

Unconditional. After node A finishes, always run node B.

```python
graph.add_edge("thread_content", "bug_details")
```

### Conditional edges

A function examines the current state and returns the name of the next node.

```python
def after_duplicate_check(state: BugReportState) -> str:
    """Decide whether to link existing or create new."""
    if state["duplicate_task"] is not None:
        return "link_existing"
    return "create_new"

graph.add_conditional_edges(
    "duplicate_check",           # Source node
    after_duplicate_check,       # Routing function
    {                            # Map of return values to node names
        "link_existing": "link_existing",
        "create_new": "create_new",
    },
)
```

The routing function must be **deterministic** — no LLM calls, no API calls, just read the state and return a string. If you need an LLM to decide the route, make that a separate node that writes the decision to state, then use a conditional edge that reads it.

```python
# Pattern: LLM decides, edge reads the decision

def severity_classification(state: BugReportState) -> dict:
    """Use an LLM to classify bug severity."""
    model = get_model("classification")
    severity = model.invoke(f"Classify this bug: {state['bug_description']}")
    return {"severity": severity.strip().lower()}

def route_by_severity(state: BugReportState) -> str:
    """Route based on severity (deterministic — just reads state)."""
    if state["severity"] == "critical":
        return "page_oncall"
    return "standard_assignment"

graph.add_edge("bug_details", "severity_classification")
graph.add_conditional_edges("severity_classification", route_by_severity)
```

### Entry and exit points

```python
graph.set_entry_point("first_node")         # Where execution starts
graph.add_edge("last_node", END)             # Where execution ends

# Multiple exit points are fine — conditional edges can route to END
def should_stop(state) -> str:
    if state["error"]:
        return END
    return "next_node"
```

### Loops

LangGraph supports cycles. A node can route back to a previous node. This is how you build retry logic or iterative refinement.

```python
def quality_check(state: NdaReviewState) -> dict:
    """Check if the analysis meets quality thresholds."""
    is_sufficient = len(state["clause_list"]) > 0 and state["overall_risk_level"] != ""
    return {"analysis_sufficient": is_sufficient, "retry_count": state.get("retry_count", 0) + 1}

def after_quality_check(state: NdaReviewState) -> str:
    if state["analysis_sufficient"] or state["retry_count"] >= 3:
        return "format_report"
    return "clause_extraction"  # Loop back

graph.add_conditional_edges("quality_check", after_quality_check)
```

Always include a maximum iteration guard. Infinite loops in production will burn your budget and timeout.


---

## 5. Checkpointing & Persistence

By default, LangGraph runs in-memory — state exists only during execution and disappears when the graph finishes. For long-running or pausable workflows, you need a checkpointer.

### What checkpointing does

After every node execution, the checkpointer saves the full state to a persistent store. This means:

- If the process crashes mid-graph, you can resume from the last completed node.
- You can pause a graph (e.g., waiting for human approval) and resume hours later.
- You can inspect the state at any historical point.

### Setting up a checkpointer

```python
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.checkpoint.postgres import PostgresSaver

# SQLite for development
checkpointer = SqliteSaver.from_conn_string("checkpoints.db")

# Postgres for production
checkpointer = PostgresSaver.from_conn_string(
    "postgresql://user:pass@host:5432/voliro_agents"
)

# Attach to the compiled graph
compiled_graph = graph.compile(checkpointer=checkpointer)
```

### Thread IDs

Every graph execution gets a `thread_id`. This is how LangGraph knows which checkpoint to load. Think of it as a session ID.

```python
config = {"configurable": {"thread_id": "bug-report-abc123"}}
result = compiled_graph.invoke(initial_state, config=config)
```

If you invoke the same `thread_id` again, it resumes from where it left off rather than starting over. This is the foundation of human-in-the-loop patterns.

### When to use checkpointing

- **Task delegation with follow-up**: the graph creates a task, then needs to check back in 3 days.
- **NDA review with human approval**: the graph analyzes the NDA, then pauses for a human to approve or reject.
- **Any workflow that can be interrupted**: network failures, timeouts, crashes.

### When NOT to use checkpointing

- Simple, fast workflows that complete in under 10 seconds (like bug reports). Just run them synchronously. Checkpointing adds latency and storage overhead.


---

## 6. Human-in-the-Loop

This is one of LangGraph's strongest features. You can pause a graph at any node, present the current state to a human, wait for their input, and then continue.

### The interrupt mechanism

```python
from langgraph.graph import StateGraph, END

class ApprovalState(TypedDict):
    proposal: str
    analysis: str
    human_decision: Optional[str]     # "approve" or "reject"
    human_feedback: Optional[str]
    final_action: str

def present_for_review(state: ApprovalState) -> dict:
    """Prepare the analysis for human review."""
    return {"analysis": state["analysis"]}  # State is saved here

def route_after_review(state: ApprovalState) -> str:
    if state["human_decision"] == "approve":
        return "execute_action"
    return "revise_proposal"

graph = StateGraph(ApprovalState)
graph.add_node("analyze", analyze_proposal)
graph.add_node("present_for_review", present_for_review)
graph.add_node("execute_action", execute_action)
graph.add_node("revise_proposal", revise_proposal)

graph.set_entry_point("analyze")
graph.add_edge("analyze", "present_for_review")

# The graph pauses after present_for_review because it needs
# human_decision to be set before routing can work.
# You use interrupt_before or interrupt_after to control this.

compiled = graph.compile(
    checkpointer=checkpointer,
    interrupt_after=["present_for_review"],  # Pause here
)
```

### The resume flow

```python
# Step 1: Start the graph (runs until interrupt)
config = {"configurable": {"thread_id": "nda-review-001"}}
partial_result = compiled.invoke(initial_state, config=config)
# Graph is now paused. State is saved.

# Step 2: Human makes a decision (could be hours later)
# Update the state with human input
compiled.update_state(
    config=config,
    values={"human_decision": "approve", "human_feedback": "Looks good"},
)

# Step 3: Resume the graph
final_result = compiled.invoke(None, config=config)




------
Benchmark lazy prompt yolo

Hi, I would like to add some variables to my model, what parameters and values and equations do u suggest would fit my current model?

-------

-------

/create_auxiliary_variable add a new aux_variable whose value is the equation of the multiplication of its two parameters, which will be the stock resources that we have with the birth rate variable we already have


-------
# Graph continues from where it paused, with the human input in state
```
