/**
 * Builds the "R.R.S. International School: Staff Details" Google Form, with all questions,
 * options and checks, plus its response sheet (locale India, so dates come out dd/mm/yyyy).
 * The question titles match what backend/scripts/import-staff.ts looks for. Don't rename them.
 *
 * How to use:
 *   1. Open https://script.google.com while signed in to the school's Google account.
 *   2. New project → delete what is there → paste this whole file → Save.
 *   3. Choose the function "createStaffForm" at the top → Run → allow access when asked.
 *   4. Open View → Logs (or the Execution log): it shows the form link to share and the
 *      edit link. The form and the response sheet are in your Google Drive.
 * Run it once. Each run makes a new form.
 */
function createStaffForm() {
  var form = FormApp.create('R.R.S. International School: Staff Details');
  form.setDescription(
    'Please fill in your details for the school\'s records. Fill it in only once. ' +
    'If you made a mistake, fill it in again with the same mobile number and your latest answer will be used.\n\n' +
    'Teachers, Principal, Office and Accounts staff: give an email you can open. ' +
    'You will log in to the school app with it.'
  );
  form.setCollectEmail(false);
  form.setLimitOneResponsePerUser(false); // staff may not have a Google account
  form.setAllowResponseEdits(false);
  form.setConfirmationMessage('Thank you. Your details have been sent to the school office.');

  var mobileCheck = FormApp.createTextValidation()
    .setHelpText('Enter your 10-digit mobile number (no +91, no spaces)')
    .requireTextMatchesPattern('^[6-9][0-9]{9}$')
    .build();

  form.addTextItem().setTitle('Full name').setHelpText('As on Aadhaar').setRequired(true);

  form.addTextItem().setTitle('Mobile number').setValidation(mobileCheck).setRequired(true);

  form.addTextItem()
    .setTitle('Email address')
    .setHelpText('Required for Teachers, Principal, Office and Accounts staff (used to log in)')
    .setValidation(FormApp.createTextValidation().setHelpText('Enter a valid email').requireTextIsEmail().build())
    .setRequired(false);

  form.addMultipleChoiceItem().setTitle('Gender').setChoiceValues(['Male', 'Female', 'Other']).setRequired(true);

  form.addDateItem().setTitle('Date of birth').setIncludesYear(true).setRequired(true);

  form.addListItem()
    .setTitle('Role / designation')
    .setChoiceValues([
      'Principal', 'Vice Principal', 'Coordinator', 'Teacher', 'Office staff', 'Accountant',
      'Driver', 'Guard / Security', 'Cleaning staff', 'Helper / Support staff', 'Other',
    ])
    .setRequired(true);

  form.addTextItem().setTitle('Highest qualification').setHelpText('e.g. B.Ed, M.A., 12th, 10th').setRequired(false);

  form.addDateItem().setTitle('Date of joining this school').setIncludesYear(true).setRequired(true);

  form.addTextItem().setTitle('Father\'s / Husband\'s name').setRequired(false);

  form.addParagraphTextItem().setTitle('Home address').setHelpText('Village, post, district').setRequired(true);

  form.addTextItem().setTitle('Emergency contact name').setRequired(false);

  form.addTextItem()
    .setTitle('Emergency contact mobile number')
    .setValidation(FormApp.createTextValidation()
      .setHelpText('Enter a 10-digit mobile number (no +91, no spaces)')
      .requireTextMatchesPattern('^[6-9][0-9]{9}$')
      .build())
    .setRequired(false);

  form.addListItem()
    .setTitle('Blood group')
    .setChoiceValues(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Don\'t know'])
    .setRequired(false);

  // Response sheet, India locale so dates export as dd/mm/yyyy.
  var sheet = SpreadsheetApp.create('Staff Details (responses)');
  sheet.setSpreadsheetLocale('en_IN');
  sheet.setSpreadsheetTimeZone('Asia/Kolkata');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());

  Logger.log('Share this link with staff: ' + form.getPublishedUrl());
  Logger.log('Edit the form: ' + form.getEditUrl());
  Logger.log('Response sheet: ' + sheet.getUrl());
}
