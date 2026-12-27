/* One answer from the database, shared by requests that arrive together.
 *
 * The CDN keeps each address's answer for five minutes, but every made-up
 * address (/product/anything, or ?anything behind an endpoint) is new to it and
 * used to read the whole catalogue again. Now they share a read that is at most
 * a few seconds old, which is far less than the CDN already allows.
 *
 * A failed read is never kept, nor one from before midnight in New York, when a
 * sale starts or ends. Per running instance, like all memory here. */
var sales = require('./sales.js');

var KEEP_MS = 5000;

function reuse(read) {
  var kept = null;

  function answer() {
    var now = Date.now(), day = sales.todayInNewYork();
    if (kept && kept.day === day && Math.abs(now - kept.at) < KEEP_MS) return kept.reading;
    var mine = kept = { at: now, day: day, reading: read() };
    mine.reading.catch(function () { if (kept === mine) kept = null; });
    return mine.reading;
  }

  /* For tests, which change the shop between one request and the next. */
  answer.forget = function () { kept = null; };
  return answer;
}

module.exports = { KEEP_MS: KEEP_MS, reuse: reuse };
