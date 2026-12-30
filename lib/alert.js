/* The email that says an inquiry has come in.
 *
 * It goes out after the inquiry is saved and it can never undo that: whatever
 * happens here, notifyNewInquiry() answers true or false and never throws. It
 * carries no name, number, message or piece. Those stay in the App, so an inbox
 * that is ever read by someone else gives nothing away.
 */

var FROM = 'Meraki by Saima website <alerts@mail.merakibysaima.com>';
var TO = 'hello@merakibysaima.com';
var SUBJECT = 'New inquiry on the website';
var TEXT = 'A new inquiry has come in on merakibysaima.com.\n\n'
  + 'Open the Meraki App to see who wrote and which pieces they asked about.\n\n'
  + 'This email leaves out the customer\'s details on purpose.\n';

/* The customer is still waiting for their answer while this runs. */
var TIMEOUT_MS = 3000;

/* The account sends a limited number of emails a day and other things depend on
   it, so a flood of inquiries must not use them all. Per instance, like the
   limit in api/inquiries.js. Every inquiry is in the App either way. */
var DAY_MS = 24 * 60 * 60 * 1000;
var DAY_MAX = 20;
var sent = [];

function log(what) {
  if (console && console.error) console.error('[lib/alert]', what);
}

/* `id` is the saved inquiry's own. Resend sends one email per key, however often
   it is asked. */
function notifyNewInquiry(id) {
  var key = process.env.RESEND_API_KEY;
  /* Previews and local copies save to the same shop, and stay quiet. */
  if (!key || process.env.VERCEL_ENV !== 'production') return Promise.resolve(false);

  var now = Date.now();
  sent = sent.filter(function (t) { return now - t < DAY_MS; });
  if (sent.length >= DAY_MAX) {
    log('daily limit reached, no email sent');
    return Promise.resolve(false);
  }
  sent.push(now);

  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
  return Promise.resolve().then(function () {
    return fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'inquiry-' + id
      },
      body: JSON.stringify({ from: FROM, to: [TO], subject: SUBJECT, text: TEXT })
    });
  }).then(function (res) {
    if (!res.ok) log('Resend answered ' + res.status);
    return res.ok;
  }).catch(function (err) {
    log(err && err.name === 'AbortError' ? 'Resend took too long' : 'Resend could not be reached');
    return false;
  }).finally(function () { clearTimeout(timer); });
}

/* For tests: as if the function had just started. */
notifyNewInquiry.forget = function () { sent = []; };

module.exports = { notifyNewInquiry: notifyNewInquiry };
