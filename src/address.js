export const HOME = 'gfedschedule.com';

/** Where to send someone who typed the address with www or without https, or null if they are already in the right place. Sign-in only sticks over https. */
export function rightAddress(url) {
  const wrong = url.hostname === `www.${HOME}` || (url.hostname === HOME && url.protocol === 'http:');
  return wrong ? `https://${HOME}${url.pathname}${url.search}` : null;
}
