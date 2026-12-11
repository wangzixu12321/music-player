'use strict';
// WebRTC connection settings shared by the player (wifi.js) and the sender page (send.html).
//
// A direct connection is always tried first. An installed (home screen) web app on iOS gets no
// local-network permission, so it cannot reach the computer directly; the TURN relay is the fallback.
// The data channel is encrypted end to end, so the relay only forwards bytes it cannot read.
//
// The TURN credential below is a free-tier Metered credential. It is necessarily public (this is a
// static site); it only grants relay bandwidth and can be rotated in the Metered dashboard.
// Adding ?relay=1 to the page URL forces the relay path, for testing.
const RTC = (() => {
  const user = '4294e49d600786906b1d63df', pass = '+qKjWNv4de6Qg/Io';
  const turn = urls => ({ urls, username: user, credential: pass });
  const config = {
    iceServers: [
      { urls: 'stun:stun.relay.metered.ca:80' },
      turn('turn:standard.relay.metered.ca:80'),
      turn('turn:standard.relay.metered.ca:80?transport=tcp'),
      turn('turn:standard.relay.metered.ca:443'),
      turn('turns:standard.relay.metered.ca:443?transport=tcp'),
    ],
    iceTransportPolicy: new URLSearchParams(location.search).has('relay') ? 'relay' : 'all',
  };

  // True if the connection ended up going through the relay rather than directly.
  async function isRelayed(pc) {
    try {
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach(r => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
      if (!pair) stats.forEach(r => { if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) pair = r; });
      if (!pair) return false;
      const local = stats.get(pair.localCandidateId), remote = stats.get(pair.remoteCandidateId);
      return !!((local && local.candidateType === 'relay') || (remote && remote.candidateType === 'relay'));
    } catch (e) { return false; }
  }

  return { config, isRelayed };
})();
