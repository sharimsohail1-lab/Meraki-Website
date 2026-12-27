/* script.js is one browser script with nothing to import. These pull single
 * functions and constants out of it, so that a rule written both there and on
 * the server can be compared by running the two of them. */
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..', '..');
function read(file) { return fs.readFileSync(path.join(ROOT, file), 'utf8'); }

/* `names` are top-level functions or one-statement variables in script.js.
   `globals` stands in for whatever they expect the browser to provide. */
function fromScript(names, globals) {
  var source = read('script.js');
  var code = names.map(function (name) {
    var fn = source.match(new RegExp('^function ' + name + '\\([\\s\\S]*?^}', 'm'));
    var variable = source.match(new RegExp('^var ' + name + ' = [\\s\\S]*?;[ \\t]*$', 'm'));
    if (!fn && !variable) throw new Error(name + ' is no longer in script.js');
    return (fn || variable)[0];
  }).join('\n');
  var context = vm.createContext(Object.assign({}, globals));
  vm.runInContext(code, context);
  return context;
}

module.exports = { ROOT: ROOT, read: read, fromScript: fromScript };
