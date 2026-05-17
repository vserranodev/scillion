Loaded 15,549 rows, 42 columns

======================================================================
1. MONTHLY AGGREGATION (Jan 2015 – Dec 2017)
======================================================================
      date     revenue  orders  avg_discount_rate  avg_profit_ratio  total_profit  avg_shipping_lag  units_sold
2015-01-01  77368.0900     402             0.1027            0.0641    -6863.1667           58.0050    885.0000
2015-02-01  72869.0382     389             0.1064            0.1128     4774.9341           58.4036    885.0000
2015-03-01 106885.1830     533             0.1056            0.1418    13110.7296           53.3715   1167.0862
2015-04-01 109259.7298     588             0.1049            0.1090    11982.2207           50.9592   1317.0000
2015-05-01 106234.3136     557             0.0977            0.1137    12004.4158           56.0862   1229.6031
2015-06-01 104775.1657     521             0.1005            0.1315    10410.8802           57.2150   1155.0000
2015-07-01 118399.2090     590             0.1024            0.1093    13871.6526           53.6441   1283.3863
2015-08-01 111680.8040     572             0.1083            0.1466    16626.9910           52.4388   1335.0000
2015-09-01  77957.3033     409             0.1024            0.1240     8758.4294           60.0709    883.0000
2015-10-01  64502.0569     333             0.1033            0.1011     7296.2749           72.7628    720.0000
2015-11-01  64285.9714     332             0.1110            0.0974     5113.7570           64.1235    739.0000
2015-12-01  73116.7949     394             0.1085            0.0882     5297.9543           54.7056    854.0000
2016-01-01  74520.5266     380             0.1012            0.0864     7770.4945           53.3368    844.0000
2016-02-01  77698.7252     395             0.1031            0.1431    10686.7075           61.0937    903.0000
2016-03-01  89453.3959     450             0.1039            0.1316    11154.9267           68.3089    983.0000
2016-04-01  82217.1887     420             0.1003            0.1148     8714.6821           71.2310    957.0000
2016-05-01  89243.8493     481             0.0980            0.1359    13098.7220           69.2183   1007.0000
2016-06-01 116420.9114     573             0.1047            0.0930    10969.1443           68.0908   1266.0000
2016-07-01 107251.5389     554             0.1037            0.1203    13493.4207           62.5975   1228.0000
2016-08-01  99005.8773     502             0.1050            0.1347    12798.0510           69.0996   1134.0000
2016-09-01  80176.2963     408             0.0952            0.1081     9776.9800           65.8676    907.4136
2016-10-01  70053.1558     357             0.1002            0.1466    10063.8347           73.4594    754.8152
2016-11-01  61930.4121     321             0.1056            0.1392     8190.3258           74.1900    718.0000
2016-12-01  50389.8858     260             0.1045            0.1515     7279.3791           78.2385    562.0000
2017-01-01  57906.1482     299             0.1032            0.1215     5794.0633           72.4013    651.0000
2017-02-01  60050.7365     319             0.0964            0.1407     7326.6725           64.4437    674.0000
2017-03-01 116228.4998     579             0.1015            0.1190    12657.9644           54.5810   1312.0000
2017-04-01 106783.7669     530             0.1011            0.1253    12962.9482           53.1170   1154.0000
2017-05-01 101443.9438     504             0.1057            0.1118    12351.6686           56.5119   1049.0000
2017-06-01 101049.4857     486             0.0991            0.0965    11419.6513           64.5926   1124.0000
2017-07-01 105108.7561     492             0.1019            0.0923     8115.4035           57.4187   1046.4227
2017-08-01 101642.2485     481             0.0973            0.1346    12802.3205           53.7842   1065.0000
2017-09-01  92802.7032     396             0.1079            0.1422    13445.9194           75.0732    807.0000
2017-10-01  52775.1847     198             0.0973            0.1871     8961.4438           88.0657    338.0000
2017-11-01  51223.4067     166             0.1082            0.1269     4763.9387          108.4518    263.0000
2017-12-01  49112.1842     209             0.1040            0.1482     7145.6974           80.2344    292.0000

======================================================================
2. STATIONARITY — ADF Test + Descriptive Stats
======================================================================

  revenue
    Mean=85606.1802  Std=21328.6434  Min=49112.1842  Max=118399.2090
    ADF stat=-2.7684   p-value=0.0094   => STATIONARY

  orders
    Mean=427.2222  Std=114.6698  Min=166.0000  Max=590.0000
    ADF stat=-2.7977   p-value=0.0088   => STATIONARY

  avg_discount_rate
    Mean=0.1029  Std=0.0037  Min=0.0952  Max=0.1110
    ADF stat=-4.1103   p-value=0.0003   => STATIONARY

  avg_profit_ratio
    Mean=0.1220  Std=0.0234  Min=0.0641  Max=0.1871
    ADF stat=-3.3381   p-value=0.0022   => STATIONARY

  total_profit
    Mean=9559.1509  Std=4062.3158  Min=-6863.1667  Max=16626.9910
    ADF stat=-4.6299   p-value=0.0001   => STATIONARY

  avg_shipping_lag
    Mean=64.8665  Std=11.7133  Min=50.9592  Max=108.4518
    ADF stat=-3.1823   p-value=0.0033   => STATIONARY

  units_sold
    Mean=930.3535  Std=280.9181  Min=263.0000  Max=1335.0000
    ADF stat=-2.3068   p-value=0.0279   => STATIONARY

======================================================================
3. SEASONALITY — Monthly Averages Across 2015-2017
======================================================================

  Monthly averages (rows = months, cols = variables):
          revenue   orders  avg_discount_rate  avg_profit_ratio  total_profit  avg_shipping_lag  units_sold
month                                                                                                      
Jan    69931.5883 360.3333             0.1024            0.0907     2233.7970           61.2477    793.3333
Feb    70206.1666 367.6667             0.1020            0.1322     7596.1047           61.3137    820.6667
Mar   104189.0262 520.6667             0.1037            0.1308    12307.8735           58.7538   1154.0287
Apr    99420.2285 512.6667             0.1021            0.1163    11219.9503           58.4357   1142.6667
May    98974.0356 514.0000             0.1005            0.1205    12484.9355           60.6055   1095.2010
Jun   107415.1876 526.6667             0.1014            0.1070    10933.2253           63.2994   1181.6667
Jul   110253.1680 545.3333             0.1027            0.1073    11826.8256           57.8867   1185.9363
Aug   104109.6433 518.3333             0.1035            0.1387    14075.7875           58.4409   1178.0000
Sep    83645.4343 404.3333             0.1018            0.1248    10660.4429           67.0039    865.8045
Oct    62443.4658 296.0000             0.1003            0.1450     8773.8511           78.0959    604.2717
Nov    59146.5967 273.0000             0.1083            0.1212     6022.6738           82.2551    573.3333
Dec    57539.6216 287.6667             0.1057            0.1293     6574.3436           71.0595    569.3333

  Peak and Trough by variable:
    revenue                    Peak=Jul(07) [110253.1680]   Trough=Dec(12) [57539.6216]
    orders                     Peak=Jul(07) [545.3333]   Trough=Nov(11) [273.0000]
    avg_discount_rate          Peak=Nov(11) [0.1083]   Trough=Oct(10) [0.1003]
    avg_profit_ratio           Peak=Oct(10) [0.1450]   Trough=Jan(01) [0.0907]
    total_profit               Peak=Aug(08) [14075.7875]   Trough=Jan(01) [2233.7970]
    avg_shipping_lag           Peak=Nov(11) [82.2551]   Trough=Jul(07) [57.8867]
    units_sold                 Peak=Jul(07) [1185.9363]   Trough=Dec(12) [569.3333]

======================================================================
4. CONTEMPORANEOUS PEARSON CORRELATION MATRIX (7×7)
======================================================================
                   revenue  orders  avg_discount_rate  avg_profit_ratio  total_profit  avg_shipping_lag  units_sold
revenue             1.0000  0.9707            -0.0671           -0.2447        0.6276           -0.6637      0.9472
orders              0.9707  1.0000            -0.0769           -0.3039        0.5806           -0.7648      0.9911
avg_discount_rate  -0.0671 -0.0769             1.0000           -0.1305       -0.1214            0.0861     -0.0689
avg_profit_ratio   -0.2447 -0.3039            -0.1305            1.0000        0.4194            0.4076     -0.3253
total_profit        0.6276  0.5806            -0.1214            0.4194        1.0000           -0.2502      0.5520
avg_shipping_lag   -0.6637 -0.7648             0.0861            0.4076       -0.2502            1.0000     -0.7816
units_sold          0.9472  0.9911            -0.0689           -0.3253        0.5520           -0.7816      1.0000

  Top 5 strongest correlations:
    orders <-> units_sold:  r=0.9911  (POSITIVE)
    revenue <-> orders:  r=0.9707  (POSITIVE)
    revenue <-> units_sold:  r=0.9472  (POSITIVE)
    avg_shipping_lag <-> units_sold:  r=-0.7816  (NEGATIVE)
    orders <-> avg_shipping_lag:  r=-0.7648  (NEGATIVE)

======================================================================
5. LAG CORRELATIONS — All 42 Ordered Pairs × Lags 1,2,3
======================================================================
  Lead variable             Lag variable               Lag         r     p-val  Flag
  --------------------------------------------------------------------------------
  revenue                   orders                       1    0.6632    0.0000  ** SIGNIFICANT **
  revenue                   orders                       2    0.2291    0.1924  
  revenue                   orders                       3   -0.1735    0.3342  
  revenue                   avg_discount_rate            1   -0.2041    0.2395  
  revenue                   avg_discount_rate            2   -0.0937    0.5982  
  revenue                   avg_discount_rate            3    0.0555    0.7588  
  revenue                   avg_profit_ratio             1   -0.0656    0.7082  
  revenue                   avg_profit_ratio             2   -0.0101    0.9549  
  revenue                   avg_profit_ratio             3    0.0143    0.9373  
  revenue                   total_profit                 1    0.6885    0.0000  ** SIGNIFICANT **
  revenue                   total_profit                 2    0.3417    0.0480  
  revenue                   total_profit                 3   -0.0827    0.6472  
  revenue                   avg_shipping_lag             1   -0.4470    0.0071  ** SIGNIFICANT **
  revenue                   avg_shipping_lag             2    0.0168    0.9248  
  revenue                   avg_shipping_lag             3    0.2668    0.1334  
  revenue                   units_sold                   1    0.6456    0.0000  ** SIGNIFICANT **
  revenue                   units_sold                   2    0.2174    0.2167  
  revenue                   units_sold                   3   -0.1678    0.3505  
  orders                    revenue                      1    0.7394    0.0000  ** SIGNIFICANT **
  orders                    revenue                      2    0.3770    0.0280  
  orders                    revenue                      3   -0.0046    0.9798  
  orders                    avg_discount_rate            1   -0.2019    0.2447  
  orders                    avg_discount_rate            2   -0.1201    0.4985  
  orders                    avg_discount_rate            3    0.0775    0.6680  
  orders                    avg_profit_ratio             1   -0.1697    0.3298  
  orders                    avg_profit_ratio             2   -0.0842    0.6360  
  orders                    avg_profit_ratio             3   -0.0506    0.7798  
  orders                    total_profit                 1    0.6790    0.0000  ** SIGNIFICANT **
  orders                    total_profit                 2    0.3856    0.0243  
  orders                    total_profit                 3   -0.0065    0.9714  
  orders                    avg_shipping_lag             1   -0.5599    0.0005  ** SIGNIFICANT **
  orders                    avg_shipping_lag             2   -0.1302    0.4628  
  orders                    avg_shipping_lag             3    0.1539    0.3925  
  orders                    units_sold                   1    0.7499    0.0000  ** SIGNIFICANT **
  orders                    units_sold                   2    0.3491    0.0430  
  orders                    units_sold                   3   -0.0347    0.8481  
  avg_discount_rate         revenue                      1   -0.2814    0.1016  
  avg_discount_rate         revenue                      2   -0.1130    0.5245  
  avg_discount_rate         revenue                      3    0.0028    0.9877  
  avg_discount_rate         orders                       1   -0.1961    0.2588  
  avg_discount_rate         orders                       2   -0.0686    0.6997  
  avg_discount_rate         orders                       3    0.0477    0.7921  
  avg_discount_rate         avg_profit_ratio             1   -0.0703    0.6884  
  avg_discount_rate         avg_profit_ratio             2   -0.3525    0.0409  
  avg_discount_rate         avg_profit_ratio             3   -0.0466    0.7968  
  avg_discount_rate         total_profit                 1   -0.2463    0.1538  
  avg_discount_rate         total_profit                 2   -0.2910    0.0950  
  avg_discount_rate         total_profit                 3   -0.0646    0.7210  
  avg_discount_rate         avg_shipping_lag             1   -0.1434    0.4112  
  avg_discount_rate         avg_shipping_lag             2   -0.0210    0.9060  
  avg_discount_rate         avg_shipping_lag             3   -0.2434    0.1723  
  avg_discount_rate         units_sold                   1   -0.1802    0.3003  
  avg_discount_rate         units_sold                   2   -0.0375    0.8330  
  avg_discount_rate         units_sold                   3    0.0499    0.7827  
  avg_profit_ratio          revenue                      1   -0.2196    0.2050  
  avg_profit_ratio          revenue                      2   -0.4195    0.0135  ** SIGNIFICANT **
  avg_profit_ratio          revenue                      3   -0.0965    0.5933  
  avg_profit_ratio          orders                       1   -0.2941    0.0864  
  avg_profit_ratio          orders                       2   -0.4027    0.0182  ** SIGNIFICANT **
  avg_profit_ratio          orders                       3   -0.0947    0.6001  
  avg_profit_ratio          avg_discount_rate            1    0.0507    0.7723  
  avg_profit_ratio          avg_discount_rate            2   -0.1952    0.2686  
  avg_profit_ratio          avg_discount_rate            3    0.1500    0.4046  
  avg_profit_ratio          total_profit                 1   -0.0755    0.6665  
  avg_profit_ratio          total_profit                 2   -0.3150    0.0695  
  avg_profit_ratio          total_profit                 3   -0.2151    0.2294  
  avg_profit_ratio          avg_shipping_lag             1    0.5981    0.0001  ** SIGNIFICANT **
  avg_profit_ratio          avg_shipping_lag             2    0.4102    0.0160  ** SIGNIFICANT **
  avg_profit_ratio          avg_shipping_lag             3    0.0826    0.6479  
  avg_profit_ratio          units_sold                   1   -0.3211    0.0600  
  avg_profit_ratio          units_sold                   2   -0.4245    0.0123  ** SIGNIFICANT **
  avg_profit_ratio          units_sold                   3   -0.1161    0.5200  
  total_profit              revenue                      1    0.3609    0.0332  
  total_profit              revenue                      2   -0.1452    0.4125  
  total_profit              revenue                      3   -0.2463    0.1670  
  total_profit              orders                       1    0.2987    0.0814  
  total_profit              orders                       2   -0.1682    0.3416  
  total_profit              orders                       3   -0.3104    0.0787  
  total_profit              avg_discount_rate            1   -0.1785    0.3051  
  total_profit              avg_discount_rate            2   -0.2531    0.1486  
  total_profit              avg_discount_rate            3    0.1285    0.4759  
  total_profit              avg_profit_ratio             1    0.0896    0.6089  
  total_profit              avg_profit_ratio             2   -0.0732    0.6808  
  total_profit              avg_profit_ratio             3    0.0313    0.8628  
  total_profit              avg_shipping_lag             1    0.0382    0.8274  
  total_profit              avg_shipping_lag             2    0.3283    0.0580  
  total_profit              avg_shipping_lag             3    0.3350    0.0567  
  total_profit              units_sold                   1    0.2747    0.1103  
  total_profit              units_sold                   2   -0.1727    0.3288  
  total_profit              units_sold                   3   -0.3062    0.0831  
  avg_shipping_lag          revenue                      1   -0.6299    0.0001  ** SIGNIFICANT **
  avg_shipping_lag          revenue                      2   -0.4023    0.0183  ** SIGNIFICANT **
  avg_shipping_lag          revenue                      3   -0.1191    0.5092  
  avg_shipping_lag          orders                       1   -0.6686    0.0000  ** SIGNIFICANT **
  avg_shipping_lag          orders                       2   -0.3845    0.0248  
  avg_shipping_lag          orders                       3   -0.0805    0.6563  
  avg_shipping_lag          avg_discount_rate            1    0.0586    0.7383  
  avg_shipping_lag          avg_discount_rate            2    0.0729    0.6820  
  avg_shipping_lag          avg_discount_rate            3   -0.1039    0.5649  
  avg_shipping_lag          avg_profit_ratio             1    0.2620    0.1283  
  avg_shipping_lag          avg_profit_ratio             2    0.1097    0.5367  
  avg_shipping_lag          avg_profit_ratio             3    0.1342    0.4567  
  avg_shipping_lag          total_profit                 1   -0.5070    0.0019  ** SIGNIFICANT **
  avg_shipping_lag          total_profit                 2   -0.3581    0.0376  
  avg_shipping_lag          total_profit                 3    0.0039    0.9829  
  avg_shipping_lag          units_sold                   1   -0.7018    0.0000  ** SIGNIFICANT **
  avg_shipping_lag          units_sold                   2   -0.4026    0.0183  ** SIGNIFICANT **
  avg_shipping_lag          units_sold                   3   -0.0863    0.6328  
  units_sold                revenue                      1    0.7261    0.0000  ** SIGNIFICANT **
  units_sold                revenue                      2    0.3824    0.0256  
  units_sold                revenue                      3    0.0063    0.9722  
  units_sold                orders                       1    0.7512    0.0000  ** SIGNIFICANT **
  units_sold                orders                       2    0.3658    0.0334  
  units_sold                orders                       3   -0.0332    0.8543  
  units_sold                avg_discount_rate            1   -0.2038    0.2404  
  units_sold                avg_discount_rate            2   -0.1435    0.4181  
  units_sold                avg_discount_rate            3    0.0989    0.5842  
  units_sold                avg_profit_ratio             1   -0.1765    0.3104  
  units_sold                avg_profit_ratio             2   -0.0980    0.5813  
  units_sold                avg_profit_ratio             3   -0.0735    0.6844  
  units_sold                total_profit                 1    0.6582    0.0000  ** SIGNIFICANT **
  units_sold                total_profit                 2    0.3883    0.0233  
  units_sold                total_profit                 3    0.0022    0.9904  
  units_sold                avg_shipping_lag             1   -0.5905    0.0002  ** SIGNIFICANT **
  units_sold                avg_shipping_lag             2   -0.1632    0.3565  
  units_sold                avg_shipping_lag             3    0.1451    0.4205  

======================================================================
6. STOCKS vs FLOWS vs PARAMETERS — Classification
======================================================================

  revenue
    => FLOW
       Rationale: ac1=0.692, CV=0.249, stationary or weakly trending

  orders
    => FLOW
       Rationale: ac1=0.750, CV=0.268, stationary or weakly trending

  avg_discount_rate
    => PARAMETER
       Rationale: ac1=-0.036 (low persistence), CV=0.036 (very low variance => near-constant)

  avg_profit_ratio
    => FLOW
       Rationale: ac1=0.236, CV=0.192, stationary or weakly trending

  total_profit
    => FLOW
       Rationale: ac1=0.507, CV=0.425, stationary or weakly trending

  avg_shipping_lag
    => FLOW
       Rationale: ac1=0.698, CV=0.181, stationary or weakly trending

  units_sold
    => FLOW
       Rationale: ac1=0.752, CV=0.302, stationary or weakly trending

======================================================================
7. FEEDBACK LOOP DETECTION — Causal Chains |r| > 0.35
======================================================================

  All lag-correlation pairs with |r| > 0.35 (sorted by strength):
  Lead                      -> Lag var                 Lag         r     p-val
  ----------------------------------------------------------------------
  units_sold                -> orders                    1    0.7512    0.0000
  orders                    -> units_sold                1    0.7499    0.0000
  orders                    -> revenue                   1    0.7394    0.0000
  units_sold                -> revenue                   1    0.7261    0.0000
  avg_shipping_lag          -> units_sold                1   -0.7018    0.0000
  revenue                   -> total_profit              1    0.6885    0.0000
  orders                    -> total_profit              1    0.6790    0.0000
  avg_shipping_lag          -> orders                    1   -0.6686    0.0000
  revenue                   -> orders                    1    0.6632    0.0000
  units_sold                -> total_profit              1    0.6582    0.0000
  revenue                   -> units_sold                1    0.6456    0.0000
  avg_shipping_lag          -> revenue                   1   -0.6299    0.0001
  avg_profit_ratio          -> avg_shipping_lag          1    0.5981    0.0001
  units_sold                -> avg_shipping_lag          1   -0.5905    0.0002
  orders                    -> avg_shipping_lag          1   -0.5599    0.0005
  avg_shipping_lag          -> total_profit              1   -0.5070    0.0019
  revenue                   -> avg_shipping_lag          1   -0.4470    0.0071
  avg_profit_ratio          -> units_sold                2   -0.4245    0.0123
  avg_profit_ratio          -> revenue                   2   -0.4195    0.0135
  avg_profit_ratio          -> avg_shipping_lag          2    0.4102    0.0160
  avg_profit_ratio          -> orders                    2   -0.4027    0.0182
  avg_shipping_lag          -> units_sold                2   -0.4026    0.0183
  avg_shipping_lag          -> revenue                   2   -0.4023    0.0183
  units_sold                -> total_profit              2    0.3883    0.0233
  orders                    -> total_profit              2    0.3856    0.0243
  avg_shipping_lag          -> orders                    2   -0.3845    0.0248
  units_sold                -> revenue                   2    0.3824    0.0256
  orders                    -> revenue                   2    0.3770    0.0280
  units_sold                -> orders                    2    0.3658    0.0334
  total_profit              -> revenue                   1    0.3609    0.0332
  avg_shipping_lag          -> total_profit              2   -0.3581    0.0376
  avg_discount_rate         -> avg_profit_ratio          2   -0.3525    0.0409

  TOP 3 MOST LIKELY CAUSAL CHAINS:

  [1] units_sold at T => orders at T+1
       r=0.7512, p=0.0000
       Interpretation: A change in units_sold predicts a change in orders 1 month(s) later.

  [2] orders at T => units_sold at T+1
       r=0.7499, p=0.0000
       Interpretation: A change in orders predicts a change in units_sold 1 month(s) later.

  [3] orders at T => revenue at T+1
       r=0.7394, p=0.0000
       Interpretation: A change in orders predicts a change in revenue 1 month(s) later.

======================================================================
8. SUMMARY — Autocorrelation at Lag 1 (Persistence)
======================================================================

  Variable                      AC(1)  Interpretation
  ------------------------------------------------------------
  revenue                      0.6925  HIGH persistence
  orders                       0.7505  HIGH persistence
  avg_discount_rate           -0.0359  LOW persistence (mean-reverting)
  avg_profit_ratio             0.2364  LOW persistence (mean-reverting)
  total_profit                 0.5066  MODERATE persistence
  avg_shipping_lag             0.6977  HIGH persistence
  units_sold                   0.7522  HIGH persistence

======================================================================
9. QUARTERLY SHIPPING LAG ANALYSIS (2015–2017)
======================================================================

  Quarter      Orders      Revenue    Units    Avg Lag    Med Lag    Std Lag
  ------------------------------------------------------------------------------
  2015-Q1       1,324      257,122    2,937       56.3       39.0       54.4
  2015-Q2       1,666      320,269    3,702       54.6       37.0       49.6
  2015-Q3       1,571      308,037    3,501       54.9       36.0       53.9
  2015-Q4       1,059      201,905    2,313       63.3       32.0       77.5
  2016-Q1       1,225      241,673    2,730       61.3       39.0       66.3
  2016-Q2       1,472      287,882    3,230       69.4       56.0       57.4
  2016-Q3       1,464      286,434    3,269       65.7       51.0       57.6
  2016-Q4         938      182,373    2,035       75.0       46.0       75.4
  2017-Q1       1,197      234,185    2,637       61.7       36.0       66.6
  2017-Q2       1,520      309,277    3,327       57.9       39.0       59.8
  2017-Q3       1,369      299,554    2,918       61.2       40.0       63.9
  2017-Q4         573      153,111      893       91.1       49.0       92.4

  Year-over-Year by Quarter (lag trend):

  Q1:
    2015  lag=  56.3d  orders=1324  ██████████████████
    2016  lag=  61.3d  orders=1225  ████████████████████
    2017  lag=  61.7d  orders=1197  ████████████████████

  Q2:
    2015  lag=  54.6d  orders=1666  ██████████████████
    2016  lag=  69.4d  orders=1472  ███████████████████████
    2017  lag=  57.9d  orders=1520  ███████████████████

  Q3:
    2015  lag=  54.9d  orders=1571  ██████████████████
    2016  lag=  65.7d  orders=1464  █████████████████████
    2017  lag=  61.2d  orders=1369  ████████████████████

  Q4:
    2015  lag=  63.3d  orders=1059  █████████████████████
    2016  lag=  75.0d  orders= 938  █████████████████████████
    2017  lag=  91.1d  orders= 573  ██████████████████████████████

  Contemporaneous correlations (quarterly, n=12):
    orders  vs avg_lag:  r=-0.8388  p=0.0006
    revenue vs avg_lag:  r=-0.7671  p=0.0036
    units   vs avg_lag:  r=-0.8635  p=0.0003

  Lag-1 quarter cross-correlations:
    orders(t)  -> avg_lag(t+1):  r=+0.0333  p=0.9225  (not significant)
    avg_lag(t) -> orders(t+1):   r=-0.1922  p=0.5713  (not significant)

  Year-over-year mean lag (structural trend check):
    Year         Mean   Median      Std
    ----------------------------------
    2015        56.72    36.00    58.13
    2016        67.44    49.00    63.45
    2017        63.94    39.00    68.26

  Within-quarter percentile distribution:
    Quarter        p10     p25     p50     p75     p90     p95
    ----------------------------------------------------
    2015-Q1        3.0     9.0    39.0    90.0   135.0   164.0
    2015-Q2        5.0    14.0    37.0    87.0   130.0   149.8
    2015-Q3        6.0    16.0    36.0    75.0   134.0   179.0
    2015-Q4        5.0    14.0    32.0    70.5   198.4   257.2
    2016-Q1        8.0    18.0    39.0    80.0   140.0   195.4
    2016-Q2       11.0    26.0    56.0    98.0   146.0   174.3
    2016-Q3        9.0    25.0    51.0    90.0   145.0   186.0
    2016-Q4        6.0    19.0    46.0   113.5   182.0   225.0
    2017-Q1        6.0    16.0    36.0    88.0   152.0   185.1
    2017-Q2        6.0    16.0    39.0    84.0   131.0   162.0
    2017-Q3        5.0    15.0    40.0    88.0   146.1   192.0
    2017-Q4        5.0    16.0    49.0   166.0   234.8   262.4

  Key findings:
    - avg_shipping_lag is negatively correlated with demand (contemporaneous, r~-0.84)
    - Relationship is contemporaneous, NOT a 1-quarter lead-lag
    - Q4 consistently highest lag + lowest orders (seasonal pattern confirmed)
    - 2017-Q4: extreme values (lag=91d, orders=573) — truncated dataset, EXCLUDE from training
    - 2016 systematically higher lags (+10-15d vs 2015) — possible structural operational shift
    - Median lag more robust than mean (right-skewed distribution, mean inflated by outliers)
    - Recommended training window: 2015-Q1 → 2017-Q3 (11 clean quarters)

======================================================================
EDA COMPLETE
======================================================================
