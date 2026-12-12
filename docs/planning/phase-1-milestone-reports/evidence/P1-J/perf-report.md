employees: 500, audit entries: 120519, runs per case: 60
| Call | Status | p50 ms | p95 ms | max ms | p95 < 500 ms |
|---|---|---|---|---|---|
| GET /me | 200 | 1.8 | 2.2 | 2.5 | yes |
| employees page 1 (25) | 200 | 6.0 | 8.5 | 15.7 | yes |
| employees last page | 200 | 9.3 | 10.5 | 11.3 | yes |
| employees search q=Sam | 200 | 9.5 | 12.3 | 12.7 | yes |
| employees by department + sub-departments | 200 | 7.9 | 9.3 | 10.0 | yes |
| employee detail | 200 | 3.8 | 4.1 | 4.4 | yes |
| employees list, scope 'reports' user | 200 | 4.2 | 5.6 | 5.9 | yes |
| departments (all) | 200 | 2.3 | 2.5 | 2.5 | yes |
| users list | 200 | 3.9 | 4.2 | 4.7 | yes |
| roles list | 200 | 6.0 | 7.0 | 17.3 | yes |
| audit feed, newest 50 | 200 | 4.0 | 4.5 | 4.7 | yes |
| audit feed, filter action | 200 | 4.0 | 4.5 | 4.8 | yes |
| audit feed, one record's history | 200 | 4.0 | 4.6 | 4.7 | yes |
| audit feed, security only | 200 | 3.9 | 4.6 | 4.8 | yes |
| login history, newest 50 | 200 | 3.0 | 3.4 | 17.9 | yes |
| audit feed, 40 cursor pages deep | 200 | 3.7 | 4.4 | 4.7 | yes |
| POST login (wrong password; Argon2 verify, by design) | 401 | 25.6 | 30.2 | 30.2 | yes |
