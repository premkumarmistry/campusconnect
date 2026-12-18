function jobPortalRestricted(gate, now = Date.now()) {
  if (gate?.jobMode === 'restricted') return true;
  if (gate?.jobMode === 'granted') return false;
  return typeof gate?.blockedAt === 'number' && gate.blockedAt <= now;
}

module.exports = { jobPortalRestricted };
