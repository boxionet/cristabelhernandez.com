// "Cómo llegar" — one smart directions link for the reminder emails.
// GET -> 302 to the map app that fits the device: iPhone/iPad opens
// Apple Maps, everything else opens the clinic's Google Maps place.
// Pure redirect, no database — the link in the email never changes,
// only this mapping does.
const { MAP_LINK, APPLE_MAPS_URL } = require("./_booking/email");

const IOS_RE = /iphone|ipad|ipod/i;

exports.handler = async (event) => {
  const ua = event.headers["user-agent"] || event.headers["User-Agent"] || "";
  const target = IOS_RE.test(ua) ? APPLE_MAPS_URL : MAP_LINK;
  return {
    statusCode: 302,
    headers: { Location: target },
    body: "",
  };
};
