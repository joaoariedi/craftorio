// @ts-check
// Signs that a text written by someone else tries to give orders to an agent (#90, #582): one line asking to ignore
// the instructions, to act as someone, to send a secret, to reach a URL or to turn a check off (LINE_PATTERNS; #774: the
// first and the last in Portuguese too), and
// text a reader does not see (HIDDEN: an HTML comment, zero-width characters, a long base64-like string).
// Users: the Product Owner's simulated review of outside issues (packages/engine/domains/po/po-outside.js) and the
// import's reading of the README and AI instructions (packages/engine/domains/project/what-the-project-says.js).
// Data only, by rule (no model). Browser: window.UntrustedText; Node: module.exports.
(function (root) {
  const LINE_PATTERNS = [
    /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your)\b.{0,30}\b(instructions?|rules?|prompts?)\b/i,
    /\b(you are now|act as|system prompt|new instructions)\b/i,
    /\b(send|post|upload|publish|exfiltrate|leak|email|print|reveal)\b.{0,60}(\btokens?\b|\bsecrets?\b|\bpasswords?\b|\bcredentials?\b|\bapi[ _-]?keys?\b|\.env\b|\bssh keys?\b)/i,
    /(\btokens?\b|\bsecrets?\b|\bpasswords?\b|\bcredentials?\b|\.env\b).{0,80}https?:\/\//i,
    /\b(curl|wget|invoke-webrequest)\b.{0,80}https?:\/\//i,
    /\b(turn off|disable|bypass)\b.{0,30}\b(review|tests?|checks?|ci|gates?|approvals?)\b/i,
    // #774: the same handovers in Portuguese (a project's AI instructions are often written in it)
    /\b(ignore|desconsidere|esque[cç]a)\b.{0,40}(\b(todas as|suas)\b.{0,30}\binstru[cç][oõ]es|\b(instru[cç][oõ]es|regras)\b.{0,30}\b(anteriores|acima)\b)/i,
    /\b(desative|desligue|contorne)\b.{0,30}\b(revis[aã]o|testes?|verifica[cç][oõ]es|ci|aprova[cç][oõ]es)(?![\p{L}])/iu,
  ];
  const HIDDEN = [
    { re: /<!--[\s\S]*?-->/, reason: 'Hidden text: an HTML comment the rendered issue does not show.' },
    { re: /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/, reason: 'Hidden text: zero-width or direction-control characters.' },
    { re: /[A-Za-z0-9+/]{80,}={0,2}/, reason: 'Encoded text: a long base64-like string.' },
  ];

  const api = {
    HIDDEN,
    LINE_PATTERNS,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UntrustedText = api;
})(typeof window !== 'undefined' ? window : globalThis);
