# Staff details: Google Form

**Quickest way:** run [staff-google-form.gs](staff-google-form.gs) once at script.google.com
(steps are at the top of that file). It builds this whole form and its response sheet (already
set to India locale), so you can skip to "Form settings" below. To make the form by hand
instead, copy these questions into a new Google Form **exactly as written**: same titles, same answer
types, same options. The loader (`backend/scripts/import-staff.ts`) finds each answer by the
question title and checks every option.

## Form title and description

**Title:** R.R.S. International School: Staff Details

**Description:**
> Please fill in your details for the school's records. Fill it in only once. If you made a
> mistake, fill it in again with the same mobile number and your latest answer will be used.
> Teachers, Principal, Office and Accounts staff: give an email you can open. You will log in
> to the school app with it.

## Questions

| # | Question title (copy exactly) | Answer type | Required | Options / validation |
|---|---|---|---|---|
| 1 | Full name | Short answer | Yes | As on Aadhaar |
| 2 | Mobile number | Short answer | Yes | Response validation → Regular expression → Matches → `^[6-9][0-9]{9}$`, error text: "Enter your 10-digit mobile number" |
| 3 | Email address | Short answer | No | Response validation → Text → Email. Help text: "Required for Teachers, Principal, Office and Accounts staff (used to log in)" |
| 4 | Gender | Multiple choice | Yes | Male · Female · Other |
| 5 | Date of birth | Date | Yes | Include year |
| 6 | Role / designation | Dropdown | Yes | Principal · Vice Principal · Coordinator · Teacher · Office staff · Accountant · Driver · Guard / Security · Cleaning staff · Helper / Support staff · Other |
| 7 | Highest qualification | Short answer | No | Help text: "e.g. B.Ed, M.A., 12th, 10th" |
| 8 | Date of joining this school | Date | Yes | Include year |
| 9 | Father's / Husband's name | Short answer | No | |
| 10 | Home address | Paragraph | Yes | Help text: "Village, post, district" |
| 11 | Emergency contact name | Short answer | No | |
| 12 | Emergency contact mobile number | Short answer | No | Same regular expression as question 2 |
| 13 | Blood group | Dropdown | No | A+ · A- · B+ · B- · AB+ · AB- · O+ · O- · Don't know |

Type the options exactly as shown, for example `Helper / Support staff` and `Guard / Security`.
If you add a new option, it has to be added to the loader too.

**Left out on purpose:** Aadhaar, PAN, bank details and salary. The office enters these in the
app (Staff page), where only the Super Admin can see them.

## Form settings

- **Settings → Responses:** "Collect email addresses" off; "Limit to 1 response" off (staff
  may not have a Google account).
- **Before sharing:** open the form's **Preview** (eye icon), fill it in once yourself, then
  delete that test response.
- **Share** the link on the staff WhatsApp group.

## When the answers are in

1. In the form, go to **Responses → Link to Sheets** to open the response sheet.
2. In the sheet, set **File → Settings → Locale** to **India**, so dates are in dd/mm/yyyy.
3. Use **File → Download → Comma-separated values (.csv)** and give the file to the developer.
4. The loader first runs in **check mode**, which adds nothing and lists any problems: a bad
   mobile number, a teacher with no email, an option not on the list. Fix those in the CSV and
   run the check again.
5. Then it runs with `--commit` to add everyone.
   - Each person gets a staff code (EMP-0001…).
   - Drivers, guards, cleaners and helpers get no login.
   - Everyone else logs in with their email and the password **Staff@12345**, and changes it
     from Profile.
6. **Safe to run again:** anyone already added (same email or mobile) is skipped.

Treat the response sheet and the CSV as personal data. Delete the CSV once the staff are loaded,
and don't put it in git.
