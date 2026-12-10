'use strict';

// One JSON line per event. Lead contents are never logged, only ids.
module.exports = function log(level, msg, fields = {}) {
  // const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  const line = JSON.stringify({ t: new Date().toLocaleTimeString(), level, msg, ...fields });
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
};
