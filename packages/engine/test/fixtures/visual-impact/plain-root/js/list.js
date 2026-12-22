// The shop's list: shows the items in date order.
function renderList(el, items) {
  sortByDate(items);
  namesOf(items);
  el.innerHTML = items.map(function (item) { return '<li>' + item.name + '</li>'; }).join('');
}
