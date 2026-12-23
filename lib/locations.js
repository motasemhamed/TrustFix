'use strict';
const locations = require('./locations.json');
function countries() {
  return Object.keys(locations).sort().map(name => ({ name, city_count: locations[name].length }));
}
function cities(country) { return locations[country] ? [...locations[country]] : null; }
function isValid(country, city) {
  return !!(locations[country] && (!city || locations[country].includes(city)));
}
module.exports = { locations, countries, cities, isValid };
