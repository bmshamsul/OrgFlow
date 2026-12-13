employees: 500, audit entries: 120519, runs per case: 60
| Call | Status | p50 ms | p95 ms | max ms | p95 < 500 ms |
|---|---|---|---|---|---|
| GET /me | 200 | 1.8 | 2.1 | 2.3 | yes |
| employees page 1 (25) | 200 | 3.2 | 3.5 | 10.8 | yes |
| employees last page | 200 | 5.1 | 8.7 | 9.4 | yes |
| employees search q=Sam | 200 | 11.1 | 12.4 | 13.1 | yes |
| employees by department + sub-departments | 200 | 8.1 | 8.9 | 20.8 | yes |
| employee detail | 200 | 6.5 | 7.6 | 7.9 | yes |
| employees list, scope 'reports' user | 200 | 6.1 | 7.2 | 7.8 | yes |
| departments (all) | 200 | 3.0 | 3.6 | 3.8 | yes |
| users list | 200 | 4.7 | 6.3 | 7.9 | yes |
| roles list | 200 | 4.4 | 30.5 | 124.2 | yes |
| audit feed, newest 50 | 200 | 4.1 | 10.6 | 57.3 | yes |
| audit feed, filter action | 200 | 3.4 | 4.4 | 6.0 | yes |
| audit feed, one record's history | 200 | 3.5 | 4.7 | 7.6 | yes |
| audit feed, security only | 200 | 3.5 | 4.2 | 14.6 | yes |
| login history, newest 50 | 200 | 2.9 | 3.3 | 3.4 | yes |
| audit feed, 40 cursor pages deep | 200 | 3.1 | 4.4 | 5.1 | yes |
| POST login (wrong password; Argon2 verify, by design) | 401 | 29.5 | 31.3 | 31.3 | yes |
