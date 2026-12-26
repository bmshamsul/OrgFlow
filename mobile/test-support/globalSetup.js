/* global module, process */
// Fixtures put the organization in UTC; tests compute "today" in local time, so pin the zone.
module.exports = async () => {
  process.env.TZ = "UTC";
};
