/* Reading rows for many products without outgrowing one request.
 *
 * Every follow-up query names its products in the URL, and PostgREST caps how
 * many rows one response carries (1,000 by default). A catalogue that grows
 * past either limit fails in a way nobody would connect to its size: the
 * gateway refuses a long URL and the whole storefront is an error, or rows are
 * silently dropped and some pieces quietly lose their photographs or their sale
 * price. Asking in groups keeps both comfortably out of reach.
 *
 * Today's catalogue fits in one group, so this costs exactly the one request it
 * always did. Groups are read together, not one after another. */
var BATCH_SIZE = 80;

/* `read` is given a slice of ids and returns a promise of rows. null from any
   group means the table is not there to read, and is passed on as null: callers
   already treat "absent" and "empty" as different answers. */
function readInBatches(ids, read) {
  var groups = [];
  for (var i = 0; i < (ids || []).length; i += BATCH_SIZE) groups.push(ids.slice(i, i + BATCH_SIZE));
  return Promise.all(groups.map(read)).then(function (results) {
    var out = [];
    for (var j = 0; j < results.length; j++) {
      if (results[j] === null) return null;
      out = out.concat(results[j] || []);
    }
    return out;
  });
}

module.exports = { BATCH_SIZE: BATCH_SIZE, readInBatches: readInBatches };
