# Test cases: steps are checked before Continue (web and Android)

Account for every case: `shamsul` (Owner) unless a row names another. Test server data: ZOJE.

| # | Where | Steps | Expected |
|---|---|---|---|
| S1 | Web People > Add employee | Press Continue with nothing typed | Stays on step 1, "Enter a first name." under First name, the cursor is in First name, "Step 1 of 3" |
| S2 | same | Type a first name and "nobody" as personal email, Continue | Stays; "Enter a valid email address."; fix it and the message goes away; Continue moves to step 2 |
| S3 | same | Personal phone "01712345678" with no country code chosen | Stays; the country-code message |
| S4 | same | Step 2: Continue with no branch and no department | Stays; "Choose a branch." and "Choose a department."; the cursor is in Branch |
| S5 | same | Enter a code myself, leave it empty, Continue | "Enter the code, or switch back to the automatic code." |
| S6 | same | Enter a code that exists (for example E00001) | "This employee code is already in use." before the last step |
| S7 | same | Step 3 with access on and no level | "Choose an access level."; step 3 does not finish |
| S8 | same | From step 1 (empty) click "Job and placement" in the step list | Stays on step 1 with its message. With step 1 filled the click opens step 2; "OrgFlow access" stays closed until step 2 is valid (you land on step 2 with its messages) |
| S9 | same | Go to step 2, go back and clear the first name, click step 3 | You land on step 1 with the message |
| S10 | same | Fill everything and press "Add employee" | The employee is created, no error banner |
| S11 | Web Departments > Add | Continue with no name; then no parent | "Enter a name for the department." then "Choose the parent department." |
| S12 | Web Branches > Add | Name only, Continue, phone "12", Create | The country-code message; nothing is created |
| S13 | Android People > Add (+) | S1 to S10 with the phone's own controls (step dots at the top work like the web step list) | Same messages; the keyboard focuses the first field with an error |
| S14 | Android Departments and Branches > Add | S11 and S12 | Same messages |
| S15 | Both | A field marked required shows a red `*` after its label | First name, Branch, Department, Name, Parent, Sign-in email, Access level |
| S16 | Web (dark mode) | Repeat S1 | Messages and the asterisk are readable |
