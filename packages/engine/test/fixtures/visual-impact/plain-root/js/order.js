// The shop's list helpers: one puts the items in date order (in place), one reads their names.
function sortByDate(items) {
  items.sort(function (a, b) { return a.at - b.at; });
}

function namesOf(items) {
  return items.map(function (item) { return item.name.trim(); });
}
