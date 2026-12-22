// @ts-check
// The app's line icons (#343), the icon set of every screen (#503): 16 px on a 16 × 16 grid, 1.5 px stroke in the
// current colour, so the screens draw their toolbars, bars, menus, tabs and buttons with the same icons, the same
// action with the same icon everywhere (trash, copy, open, refresh, settings…), never their own SVGs (`npm run
// check`'s inline-icons rule, scripts/inline-icons.js).
// The icons are copied from Lucide (https://lucide.dev), only those in use, by scripts/lucide-icons.js (its
// ICONS: kit name → Lucide name), rescaled from Lucide's 24 grid to this one, into the generated LUCIDE block
// below; OWN holds the kit's own icons with no Lucide equivalent.
// Lucide's licence: ISC License. Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of
// Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022. Permission to use,
// copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided
// that the above copyright notice and this permission notice appear in all copies. THE SOFTWARE IS PROVIDED
// "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
// OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR
// CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
// ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
// PERFORMANCE OF THIS SOFTWARE.
// - names() → [name]: the icons of the set (the Mockups editor's pointer, desktop, tablet, phone, fit,
//   zoom-in, zoom-out, focus, chat, history, kit, more, check, play, issues, download, paperclip, share,
//   trash, compare, branch, flow, alert, close, zoom, document, link, unlink, lock, pencil; the other screens'
//   ones).
// - icon(name) → '<svg class="ui-icon" …>' markup (viewBox="0 0 16 16", width/height 16, fill="none",
//   stroke="currentColor", stroke-width="1.5", round caps and joins, aria-hidden="true": the button's text or
//   aria-label names it); an unknown name draws an empty icon of the same size (the slot keeps its place).
// - sources() → { name: { lucide, license: 'ISC' } }: the icons copied from Lucide, with their Lucide names.
// Menu entries take it as `iconHtml` (menu.js); a screen calls window.Icons.icon(name).
// Browser: window.Icons; Node: module.exports.
// load: early (the screens build their menus and buttons with it as they load)
(function (root) {
  // lucide:begin (lucide-static v0.460.0, written by scripts/lucide-icons.js: do not edit by hand)
  const LUCIDE = {
    alert: ['triangle-alert.svg', '<path d="m14.487 12-5.333-9.333a1.333 1.333 0 0 0-2.32 0l-5.333 9.333A1.333 1.333 0 0 0 2.667 14h10.667a1.333 1.333 0 0 0 1.153-2"/><path d="M8 6v2.667"/><path d="M8 11.333h0.007"/>'],
    'app-window': ['app-window.svg', '<rect x="1.333" y="2.667" width="13.333" height="10.667" rx="1.333"/><path d="M6.667 2.667v2.667"/><path d="M1.333 5.333h13.333"/><path d="M4 2.667v2.667"/>'],
    'arrow-down': ['arrow-down.svg', '<path d="M8 3.333v9.333"/><path d="m12.667 8-4.667 4.667-4.667-4.667"/>'],
    'arrow-left': ['arrow-left.svg', '<path d="m8 12.667-4.667-4.667 4.667-4.667"/><path d="M12.667 8H3.333"/>'],
    'arrow-left-right': ['arrow-left-right.svg', '<path d="M5.333 2 2.667 4.667l2.667 2.667"/><path d="M2.667 4.667h10.667"/><path d="m10.667 14 2.667-2.667-2.667-2.667"/><path d="M13.333 11.333H2.667"/>'],
    'arrow-right': ['arrow-right.svg', '<path d="M3.333 8h9.333"/><path d="m8 3.333 4.667 4.667-4.667 4.667"/>'],
    'arrow-right-to-line': ['arrow-right-to-line.svg', '<path d="M11.333 8H2"/><path d="m7.333 12 4-4-4-4"/><path d="M14 3.333v9.333"/>'],
    'arrow-up': ['arrow-up.svg', '<path d="m3.333 8 4.667-4.667 4.667 4.667"/><path d="M8 12.667V3.333"/>'],
    ban: ['ban.svg', '<circle cx="8" cy="8" r="6.667"/><path d="m3.267 3.267 9.467 9.467"/>'],
    bell: ['bell.svg', '<path d="M4 5.333a4 4 0 0 1 8 0c0 4.667 2 6 2 6H2s2-1.333 2-6"/><path d="M6.867 14a1.293 1.293 0 0 0 2.267 0"/>'],
    bot: ['bot.svg', '<path d="M8 5.333V2.667H5.333"/><rect width="10.667" height="8" x="2.667" y="5.333" rx="1.333"/><path d="M1.333 9.333h1.333"/><path d="M13.333 9.333h1.333"/><path d="M10 8.667v1.333"/><path d="M6 8.667v1.333"/>'],
    branch: ['git-branch.svg', '<line x1="4" x2="4" y1="2" y2="10"/><circle cx="12" cy="4" r="2"/><circle cx="4" cy="12" r="2"/><path d="M12 6a6 6 0 0 1-6 6"/>'],
    bug: ['bug.svg', '<path d="m5.333 1.333 1.253 1.253"/><path d="M9.413 2.587 10.667 1.333"/><path d="M6 4.753v-0.667a2.002 2.002 0 1 1 4 0v0.667"/><path d="M8 13.333c-2.2 0-4-1.8-4-4v-2a2.667 2.667 0 0 1 2.667-2.667h2.667a2.667 2.667 0 0 1 2.667 2.667v2c0 2.2-1.8 4-4 4"/><path d="M8 13.333v-6"/><path d="M4.353 6C3.067 5.867 2 4.733 2 3.333"/><path d="M4 8.667H1.333"/><path d="M2 14c0-1.4 1.133-2.6 2.533-2.667"/><path d="M13.98 3.333c0 1.4-1.067 2.533-2.333 2.667"/><path d="M14.667 8.667h-2.667"/><path d="M11.467 11.333c1.4 0.067 2.533 1.267 2.533 2.667"/>'],
    building: ['building-2.svg', '<path d="M4 14.667V2.667a1.333 1.333 0 0 1 1.333-1.333h5.333a1.333 1.333 0 0 1 1.333 1.333v12Z"/><path d="M4 8H2.667a1.333 1.333 0 0 0-1.333 1.333v4a1.333 1.333 0 0 0 1.333 1.333h1.333"/><path d="M12 6h1.333a1.333 1.333 0 0 1 1.333 1.333v6a1.333 1.333 0 0 1-1.333 1.333h-1.333"/><path d="M6.667 4h2.667"/><path d="M6.667 6.667h2.667"/><path d="M6.667 9.333h2.667"/><path d="M6.667 12h2.667"/>'],
    calendar: ['calendar.svg', '<path d="M5.333 1.333v2.667"/><path d="M10.667 1.333v2.667"/><rect width="12" height="12" x="2" y="2.667" rx="1.333"/><path d="M2 6.667h12"/>'],
    chat: ['message-square.svg', '<path d="M14 10a1.333 1.333 0 0 1-1.333 1.333H4.667l-2.667 2.667V3.333a1.333 1.333 0 0 1 1.333-1.333h9.333a1.333 1.333 0 0 1 1.333 1.333z"/>'],
    check: ['check.svg', '<path d="M13.333 4 6 11.333l-3.333-3.333"/>'],
    'chevron-down': ['chevron-down.svg', '<path d="m4 6 4 4 4-4"/>'],
    'chevron-left': ['chevron-left.svg', '<path d="m10 12-4-4 4-4"/>'],
    'chevron-right': ['chevron-right.svg', '<path d="m6 12 4-4-4-4"/>'],
    'chevron-up': ['chevron-up.svg', '<path d="m12 10-4-4-4 4"/>'],
    'circle-alert': ['circle-alert.svg', '<circle cx="8" cy="8" r="6.667"/><line x1="8" x2="8" y1="5.333" y2="8"/><line x1="8" x2="8.007" y1="10.667" y2="10.667"/>'],
    'circle-check': ['circle-check.svg', '<circle cx="8" cy="8" r="6.667"/><path d="m6 8 1.333 1.333 2.667-2.667"/>'],
    'circle-play': ['circle-play.svg', '<circle cx="8" cy="8" r="6.667"/><polygon points="6.667 5.333 10.667 8 6.667 10.667 6.667 5.333"/>'],
    clock: ['clock.svg', '<circle cx="8" cy="8" r="6.667"/><polyline points="8 4 8 8 10.667 9.333"/>'],
    close: ['x.svg', '<path d="M12 4 4 12"/><path d="m4 4 8 8"/>'],
    code: ['code.svg', '<polyline points="10.667 12 14.667 8 10.667 4"/><polyline points="5.333 4 1.333 8 5.333 12"/>'],
    coffee: ['coffee.svg', '<path d="M6.667 1.333v1.333"/><path d="M9.333 1.333v1.333"/><path d="M10.667 5.333a0.667 0.667 0 0 1 0.667 0.667v5.333a2.667 2.667 0 0 1-2.667 2.667H4.667a2.667 2.667 0 0 1-2.667-2.667V6a0.667 0.667 0 0 1 0.667-0.667h9.333a2.667 2.667 0 1 1 0 5.333h-0.667"/><path d="M4 1.333v1.333"/>'],
    cog: ['cog.svg', '<path d="M8 13.333a5.333 5.333 0 1 0 0-10.667 5.333 5.333 0 0 0 0 10.667Z"/><path d="M8 9.333a1.333 1.333 0 1 0 0-2.667 1.333 1.333 0 0 0 0 2.667Z"/><path d="M8 1.333v1.333"/><path d="M8 14.667v-1.333"/><path d="m11.333 13.773-0.667-1.153"/><path d="M7.333 6.847 4.667 2.227"/><path d="m13.773 11.333-1.153-0.667"/><path d="m2.227 4.667 1.153 0.667"/><path d="M9.333 8h5.333"/><path d="M1.333 8h1.333"/><path d="m13.773 4.667-1.153 0.667"/><path d="m2.227 11.333 1.153-0.667"/><path d="m11.333 2.227-0.667 1.153"/><path d="m7.333 9.153-2.667 4.62"/>'],
    compare: ['columns-2.svg', '<rect width="12" height="12" x="2" y="2" rx="1.333"/><path d="M8 2v12"/>'],
    copy: ['copy.svg', '<rect width="9.333" height="9.333" x="5.333" y="5.333" rx="1.333" ry="1.333"/><path d="M2.667 10.667c-0.733 0-1.333-0.6-1.333-1.333V2.667c0-0.733 0.6-1.333 1.333-1.333h6.667c0.733 0 1.333 0.6 1.333 1.333"/>'],
    crosshair: ['crosshair.svg', '<circle cx="8" cy="8" r="6.667"/><line x1="14.667" x2="12" y1="8" y2="8"/><line x1="4" x2="1.333" y1="8" y2="8"/><line x1="8" x2="8" y1="4" y2="1.333"/><line x1="8" x2="8" y1="14.667" y2="12"/>'],
    desktop: ['monitor.svg', '<rect width="13.333" height="9.333" x="1.333" y="2" rx="1.333"/><line x1="5.333" x2="10.667" y1="14" y2="14"/><line x1="8" x2="8" y1="11.333" y2="14"/>'],
    document: ['file-text.svg', '<path d="M10 1.333H4a1.333 1.333 0 0 0-1.333 1.333v10.667a1.333 1.333 0 0 0 1.333 1.333h8a1.333 1.333 0 0 0 1.333-1.333V4.667Z"/><path d="M9.333 1.333v2.667a1.333 1.333 0 0 0 1.333 1.333h2.667"/><path d="M6.667 6H5.333"/><path d="M10.667 8.667H5.333"/><path d="M10.667 11.333H5.333"/>'],
    download: ['download.svg', '<path d="M14 10v2.667a1.333 1.333 0 0 1-1.333 1.333H3.333a1.333 1.333 0 0 1-1.333-1.333v-2.667"/><polyline points="4.667 6.667 8 10 11.333 6.667"/><line x1="8" x2="8" y1="10" y2="2"/>'],
    eraser: ['eraser.svg', '<path d="m4.667 14-2.867-2.867c-0.667-0.667-0.667-1.667 0-2.267l6.4-6.4c0.667-0.667 1.667-0.667 2.267 0l3.733 3.733c0.667 0.667 0.667 1.667 0 2.267L8.667 14"/><path d="M14.667 14H4.667"/><path d="m3.333 7.333 6 6"/>'],
    expand: ['maximize-2.svg', '<polyline points="10 2 14 2 14 6"/><polyline points="6 14 2 14 2 10"/><line x1="14" x2="9.333" y1="2" y2="6.667"/><line x1="2" x2="6.667" y1="14" y2="9.333"/>'],
    eye: ['eye.svg', '<path d="M1.375 8.232a0.667 0.667 0 0 1 0-0.464 7.167 7.167 0 0 1 13.251 0 0.667 0.667 0 0 1 0 0.464 7.167 7.167 0 0 1-13.251 0"/><circle cx="8" cy="8" r="2"/>'],
    'file-stack': ['file-stack.svg', '<path d="M14 4.667h-2a1.333 1.333 0 0 1-1.333-1.333V1.333"/><path d="M14 4v4.333c0 0.533-0.467 1-1 1h-4.667c-0.533 0-1-0.467-1-1v-6c0-0.533 0.467-1 1-1H11.333Z"/><path d="M4.667 5.333v5.867c0 0.2 0.133 0.4 0.267 0.533 0.133 0.133 0.333 0.267 0.533 0.267H10"/><path d="M2 8v5.867c0 0.2 0.133 0.4 0.267 0.533 0.133 0.133 0.333 0.267 0.533 0.267H7.333"/>'],
    files: ['files.svg', '<path d="M13.333 4.667h-2a1.333 1.333 0 0 1-1.333-1.333V1.333"/><path d="M6 12a1.333 1.333 0 0 1-1.333-1.333V2.667a1.333 1.333 0 0 1 1.333-1.333h4.667l2.667 2.667v6.667a1.333 1.333 0 0 1-1.333 1.333Z"/><path d="M2 5.067v8.533A1.067 1.067 0 0 0 3.067 14.667h6.533"/>'],
    fit: ['scan.svg', '<path d="M2 4.667V3.333a1.333 1.333 0 0 1 1.333-1.333h1.333"/><path d="M11.333 2h1.333a1.333 1.333 0 0 1 1.333 1.333v1.333"/><path d="M14 11.333v1.333a1.333 1.333 0 0 1-1.333 1.333h-1.333"/><path d="M4.667 14H3.333a1.333 1.333 0 0 1-1.333-1.333v-1.333"/>'],
    flow: ['workflow.svg', '<rect width="5.333" height="5.333" x="2" y="2" rx="1.333"/><path d="M4.667 7.333v2.667a1.333 1.333 0 0 0 1.333 1.333h2.667"/><rect width="5.333" height="5.333" x="8.667" y="8.667" rx="1.333"/>'],
    focus: ['focus.svg', '<circle cx="8" cy="8" r="2"/><path d="M2 4.667V3.333a1.333 1.333 0 0 1 1.333-1.333h1.333"/><path d="M11.333 2h1.333a1.333 1.333 0 0 1 1.333 1.333v1.333"/><path d="M14 11.333v1.333a1.333 1.333 0 0 1-1.333 1.333h-1.333"/><path d="M4.667 14H3.333a1.333 1.333 0 0 1-1.333-1.333v-1.333"/>'],
    folder: ['folder.svg', '<path d="M13.333 13.333a1.333 1.333 0 0 0 1.333-1.333V5.333a1.333 1.333 0 0 0-1.333-1.333h-5.267a1.333 1.333 0 0 1-1.127-0.6L6.4 2.6A1.333 1.333 0 0 0 5.287 2H2.667a1.333 1.333 0 0 0-1.333 1.333v8.667a1.333 1.333 0 0 0 1.333 1.333Z"/>'],
    gauge: ['gauge.svg', '<path d="m8 9.333 2.667-2.667"/><path d="M2.227 12.667a6.667 6.667 0 1 1 11.547 0"/>'],
    'git-merge': ['git-merge.svg', '<circle cx="12" cy="12" r="2"/><circle cx="4" cy="4" r="2"/><path d="M4 14V6a6 6 0 0 0 6 6"/>'],
    help: ['circle-help.svg', '<circle cx="8" cy="8" r="6.667"/><path d="M6.06 6a2 2 0 0 1 3.887 0.667c0 1.333-2 2-2 2"/><path d="M8 11.333h0.007"/>'],
    history: ['history.svg', '<path d="M2 8a6 6 0 1 0 6-6 6.5 6.5 0 0 0-4.493 1.827L2 5.333"/><path d="M2 2v3.333h3.333"/><path d="M8 4.667v3.333l2.667 1.333"/>'],
    house: ['house.svg', '<path d="M10 14v-5.333a0.667 0.667 0 0 0-0.667-0.667h-2.667a0.667 0.667 0 0 0-0.667 0.667v5.333"/><path d="M2 6.667a1.333 1.333 0 0 1 0.473-1.019l4.667-3.999a1.333 1.333 0 0 1 1.721 0l4.667 3.999A1.333 1.333 0 0 1 14 6.667v6a1.333 1.333 0 0 1-1.333 1.333H3.333a1.333 1.333 0 0 1-1.333-1.333z"/>'],
    inbox: ['inbox.svg', '<polyline points="14.667 8 10.667 8 9.333 10 6.667 10 5.333 8 1.333 8"/><path d="M3.633 3.407 1.333 8v4a1.333 1.333 0 0 0 1.333 1.333h10.667a1.333 1.333 0 0 0 1.333-1.333v-4l-2.3-4.593A1.333 1.333 0 0 0 11.173 2.667H4.827a1.333 1.333 0 0 0-1.193 0.74z"/>'],
    info: ['info.svg', '<circle cx="8" cy="8" r="6.667"/><path d="M8 10.667v-2.667"/><path d="M8 5.333h0.007"/>'],
    issues: ['circle-dot.svg', '<circle cx="8" cy="8" r="6.667"/><circle cx="8" cy="8" r="0.667"/>'],
    kanban: ['kanban.svg', '<path d="M4 3.333v7.333"/><path d="M8 3.333v4"/><path d="M12 3.333v9.333"/>'],
    key: ['key-round.svg', '<path d="M1.724 11.609A1.333 1.333 0 0 0 1.333 12.552V14a0.667 0.667 0 0 0 0.667 0.667h2a0.667 0.667 0 0 0 0.667-0.667v-0.667a0.667 0.667 0 0 1 0.667-0.667h0.667a0.667 0.667 0 0 0 0.667-0.667v-0.667a0.667 0.667 0 0 1 0.667-0.667h0.115a1.333 1.333 0 0 0 0.943-0.391l0.543-0.543a4.333 4.333 0 1 0-2.667-2.667z"/><circle cx="11" cy="5" r="0.333" fill="currentColor"/>'],
    kit: ['blocks.svg', '<rect width="4.667" height="4.667" x="9.333" y="2" rx="0.667"/><path d="M6.667 14V5.333a0.667 0.667 0 0 0-0.667-0.667H2.667a0.667 0.667 0 0 0-0.667 0.667v8a0.667 0.667 0 0 0 0.667 0.667h8a0.667 0.667 0 0 0 0.667-0.667v-3.333a0.667 0.667 0 0 0-0.667-0.667H2"/>'],
    layers: ['layers.svg', '<path d="m8.553 1.453a1.333 1.333 0 0 0-1.107 0L1.733 4.053a0.667 0.667 0 0 0 0 1.22l5.72 2.607a1.333 1.333 0 0 0 1.107 0l5.72-2.6a0.667 0.667 0 0 0 0-1.22Z"/><path d="m14.667 11.767-6.113 2.773a1.333 1.333 0 0 1-1.107 0L1.333 11.767"/><path d="m14.667 8.433-6.113 2.773a1.333 1.333 0 0 1-1.107 0L1.333 8.433"/>'],
    link: ['link.svg', '<path d="M6.667 8.667a3.333 3.333 0 0 0 5.027 0.36l2-2a3.333 3.333 0 0 0-4.713-4.713l-1.147 1.14"/><path d="M9.333 7.333a3.333 3.333 0 0 0-5.027-0.36l-2 2a3.333 3.333 0 0 0 4.713 4.713l1.14-1.14"/>'],
    list: ['list.svg', '<path d="M2 8h0.007"/><path d="M2 12h0.007"/><path d="M2 4h0.007"/><path d="M5.333 8h8.667"/><path d="M5.333 12h8.667"/><path d="M5.333 4h8.667"/>'],
    'list-checks': ['list-checks.svg', '<path d="m2 11.333 1.333 1.333 2.667-2.667"/><path d="m2 4.667 1.333 1.333 2.667-2.667"/><path d="M8.667 4h5.333"/><path d="M8.667 8h5.333"/><path d="M8.667 12h5.333"/>'],
    lock: ['lock.svg', '<rect width="12" height="7.333" x="2" y="7.333" rx="1.333" ry="1.333"/><path d="M4.667 7.333V4.667a3.333 3.333 0 0 1 6.667 0v2.667"/>'],
    map: ['map.svg', '<path d="M9.404 3.702a1.333 1.333 0 0 0 1.192 0l2.439-1.22A0.667 0.667 0 0 1 14 3.079v8.509a0.667 0.667 0 0 1-0.369 0.596l-3.035 1.518a1.333 1.333 0 0 1-1.192 0l-2.808-1.404a1.333 1.333 0 0 0-1.192 0l-2.439 1.22A0.667 0.667 0 0 1 2 12.921V4.412a0.667 0.667 0 0 1 0.369-0.596l3.035-1.518a1.333 1.333 0 0 1 1.192 0z"/><path d="M10 3.843v10"/><path d="M6 2.157v10"/>'],
    'mark-github': ['github.svg', '<path d="M10 14.667v-2.667a3.2 3.2 0 0 0-0.667-2.333c2 0 4-1.333 4-3.667 0.053-0.833-0.18-1.653-0.667-2.333 0.187-0.767 0.187-1.567 0-2.333 0 0-0.667 0-2 1-1.76-0.333-3.573-0.333-5.333 0C4 1.333 3.333 1.333 3.333 1.333c-0.2 0.767-0.2 1.567 0 2.333A3.602 3.602 0 0 0 2.667 6c0 2.333 2 3.667 4 3.667-0.26 0.327-0.453 0.7-0.567 1.1-0.113 0.4-0.147 0.82-0.1 1.233v2.667"/><path d="M6 12c-3.007 1.333-3.333-1.333-4.667-1.333"/>'],
    'mark-gitlab': ['gitlab.svg', '<path d="m14.667 8.86-2.22-6.667a0.28 0.28 0 0 0-0.093-0.12 0.253 0.253 0 0 0-0.147-0.073 0.26 0.26 0 0 0-0.153 0.047 0.28 0.28 0 0 0-0.093 0.12l-1.507 4.447H5.547L4.067 2.173a0.28 0.28 0 0 0-0.067-0.12 0.253 0.253 0 0 0-0.173-0.053 0.26 0.26 0 0 0-0.153 0.047 0.28 0.28 0 0 0-0.093 0.12L1.333 8.86a0.493 0.493 0 0 0 0.18 0.553L8 14l6.46-4.587a0.473 0.473 0 0 0 0.207-0.553Z"/>'],
    mic: ['mic.svg', '<path d="M8 1.333a2 2 0 0 0-2 2v4.667a2 2 0 0 0 4 0V3.333a2 2 0 0 0-2-2Z"/><path d="M12.667 6.667v1.333a4.667 4.667 0 0 1-9.333 0v-1.333"/><line x1="8" x2="8" y1="12.667" y2="14.667"/>'],
    minus: ['minus.svg', '<path d="M3.333 8h9.333"/>'],
    'monitor-check': ['monitor-check.svg', '<path d="m6 6.667 1.333 1.333 2.667-2.667"/><rect width="13.333" height="9.333" x="1.333" y="2" rx="1.333"/><path d="M8 11.333v2.667"/><path d="M5.333 14h5.333"/>'],
    moon: ['moon.svg', '<path d="M8 2a4 4 0 0 0 6 6 6 6 0 1 1-6-6Z"/>'],
    more: ['ellipsis.svg', '<circle cx="8" cy="8" r="0.667"/><circle cx="12.667" cy="8" r="0.667"/><circle cx="3.333" cy="8" r="0.667"/>'],
    open: ['external-link.svg', '<path d="M10 2h4v4"/><path d="M6.667 9.333 14 2"/><path d="M12 8.667v4a1.333 1.333 0 0 1-1.333 1.333H3.333a1.333 1.333 0 0 1-1.333-1.333V5.333a1.333 1.333 0 0 1 1.333-1.333h4"/>'],
    package: ['package.svg', '<path d="M7.333 14.487a1.333 1.333 0 0 0 1.333 0l4.667-2.667A1.333 1.333 0 0 0 14 10.667V5.333a1.333 1.333 0 0 0-0.667-1.153l-4.667-2.667a1.333 1.333 0 0 0-1.333 0l-4.667 2.667A1.333 1.333 0 0 0 2 5.333v5.333a1.333 1.333 0 0 0 0.667 1.153z"/><path d="M8 14.667V8"/><path d="m2.2 4.667 5.135 3.156a1.333 1.333 0 0 0 1.329 0L13.8 4.667"/><path d="m5 2.847 6 3.433"/>'],
    paperclip: ['paperclip.svg', '<path d="m14.293 7.367-6.127 6.127a4 4 0 0 1-5.66-5.66l5.713-5.713A2.667 2.667 0 1 1 12 5.893l-5.727 5.713a1.333 1.333 0 0 1-1.887-1.887l5.66-5.653"/>'],
    pause: ['pause.svg', '<rect x="9.333" y="2.667" width="2.667" height="10.667" rx="0.667"/><rect x="4" y="2.667" width="2.667" height="10.667" rx="0.667"/>'],
    pencil: ['pencil.svg', '<path d="M14.116 4.541a0.667 0.667 0 0 0-2.657-2.658L2.561 10.783a1.333 1.333 0 0 0-0.333 0.553l-0.881 2.901a0.333 0.333 0 0 0 0.415 0.415l2.902-0.88a1.333 1.333 0 0 0 0.553-0.331z"/><path d="m10 3.333 2.667 2.667"/>'],
    phone: ['smartphone.svg', '<rect width="9.333" height="13.333" x="3.333" y="1.333" rx="1.333" ry="1.333"/><path d="M8 12h0.007"/>'],
    play: ['play.svg', '<polygon points="4 2 13.333 8 4 14 4 2"/>'],
    plus: ['plus.svg', '<path d="M3.333 8h9.333"/><path d="M8 3.333v9.333"/>'],
    pointer: ['mouse-pointer-2.svg', '<path d="M2.691 3.125a0.33 0.33 0 0 1 0.434-0.434l10.667 4.333a0.333 0.333 0 0 1-0.042 0.631l-4.083 1.053a1.333 1.333 0 0 0-0.959 0.957l-1.053 4.084a0.333 0.333 0 0 1-0.631 0.042z"/>'],
    power: ['power.svg', '<path d="M8 1.333v6.667"/><path d="M12.267 4.4a6 6 0 1 1-8.513 0.027"/>'],
    'pull-request': ['git-pull-request.svg', '<circle cx="12" cy="12" r="2"/><circle cx="4" cy="4" r="2"/><path d="M8.667 4h2a1.333 1.333 0 0 1 1.333 1.333v4.667"/><line x1="4" x2="4" y1="6" y2="14"/>'],
    refresh: ['refresh-cw.svg', '<path d="M2 8a6 6 0 0 1 6-6 6.5 6.5 0 0 1 4.493 1.827L14 5.333"/><path d="M14 2v3.333h-3.333"/><path d="M14 8a6 6 0 0 1-6 6 6.5 6.5 0 0 1-4.493-1.827L2 10.667"/><path d="M5.333 10.667H2v3.333"/>'],
    route: ['route.svg', '<circle cx="4" cy="12.667" r="2"/><path d="M6 12.667h5.667a2.333 2.333 0 0 0 0-4.667h-7.333a2.333 2.333 0 0 1 0-4.667H10"/><circle cx="12" cy="3.333" r="2"/>'],
    scissors: ['scissors.svg', '<circle cx="4" cy="4" r="2"/><path d="M5.413 5.413 8 8"/><path d="M13.333 2.667 5.413 10.587"/><circle cx="4" cy="12" r="2"/><path d="M9.867 9.867 13.333 13.333"/>'],
    search: ['search.svg', '<circle cx="7.333" cy="7.333" r="5.333"/><path d="m14 14-2.867-2.867"/>'],
    server: ['server.svg', '<rect width="13.333" height="5.333" x="1.333" y="1.333" rx="1.333" ry="1.333"/><rect width="13.333" height="5.333" x="1.333" y="9.333" rx="1.333" ry="1.333"/><line x1="4" x2="4.007" y1="4" y2="4"/><line x1="4" x2="4.007" y1="12" y2="12"/>'],
    settings: ['settings.svg', '<path d="M8.147 1.333h-0.293a1.333 1.333 0 0 0-1.333 1.333v0.12a1.333 1.333 0 0 1-0.667 1.153l-0.287 0.167a1.333 1.333 0 0 1-1.333 0l-0.1-0.053a1.333 1.333 0 0 0-1.82 0.487l-0.147 0.253a1.333 1.333 0 0 0 0.487 1.82l0.1 0.067a1.333 1.333 0 0 1 0.667 1.147v0.34a1.333 1.333 0 0 1-0.667 1.16l-0.1 0.06a1.333 1.333 0 0 0-0.487 1.82l0.147 0.253a1.333 1.333 0 0 0 1.82 0.487l0.1-0.053a1.333 1.333 0 0 1 1.333 0l0.287 0.167a1.333 1.333 0 0 1 0.667 1.153V13.333a1.333 1.333 0 0 0 1.333 1.333h0.293a1.333 1.333 0 0 0 1.333-1.333v-0.12a1.333 1.333 0 0 1 0.667-1.153l0.287-0.167a1.333 1.333 0 0 1 1.333 0l0.1 0.053a1.333 1.333 0 0 0 1.82-0.487l0.147-0.26a1.333 1.333 0 0 0-0.487-1.82l-0.1-0.053a1.333 1.333 0 0 1-0.667-1.16v-0.333a1.333 1.333 0 0 1 0.667-1.16l0.1-0.06a1.333 1.333 0 0 0 0.487-1.82l-0.147-0.253a1.333 1.333 0 0 0-1.82-0.487l-0.1 0.053a1.333 1.333 0 0 1-1.333 0l-0.287-0.167a1.333 1.333 0 0 1-0.667-1.153V2.667a1.333 1.333 0 0 0-1.333-1.333z"/><circle cx="8" cy="8" r="2"/>'],
    share: ['share-2.svg', '<circle cx="12" cy="3.333" r="2"/><circle cx="4" cy="8" r="2"/><circle cx="12" cy="12.667" r="2"/><line x1="5.727" x2="10.28" y1="9.007" y2="11.66"/><line x1="10.273" x2="5.727" y1="4.34" y2="6.993"/>'],
    sliders: ['sliders-horizontal.svg', '<line x1="14" x2="9.333" y1="2.667" y2="2.667"/><line x1="6.667" x2="2" y1="2.667" y2="2.667"/><line x1="14" x2="8" y1="8" y2="8"/><line x1="5.333" x2="2" y1="8" y2="8"/><line x1="14" x2="10.667" y1="13.333" y2="13.333"/><line x1="8" x2="2" y1="13.333" y2="13.333"/><line x1="9.333" x2="9.333" y1="1.333" y2="4"/><line x1="5.333" x2="5.333" y1="6.667" y2="9.333"/><line x1="10.667" x2="10.667" y1="12" y2="14.667"/>'],
    stop: ['square.svg', '<rect width="12" height="12" x="2" y="2" rx="1.333"/>'],
    sun: ['sun.svg', '<circle cx="8" cy="8" r="2.667"/><path d="M8 1.333v1.333"/><path d="M8 13.333v1.333"/><path d="m3.287 3.287 0.94 0.94"/><path d="m11.773 11.773 0.94 0.94"/><path d="M1.333 8h1.333"/><path d="M13.333 8h1.333"/><path d="m4.227 11.773-0.94 0.94"/><path d="m12.713 3.287-0.94 0.94"/>'],
    tablet: ['tablet.svg', '<rect width="10.667" height="13.333" x="2.667" y="1.333" rx="1.333" ry="1.333"/><line x1="8" x2="8.007" y1="12" y2="12"/>'],
    tag: ['tag.svg', '<path d="M8.391 1.724A1.333 1.333 0 0 0 7.448 1.333H2.667a1.333 1.333 0 0 0-1.333 1.333v4.781a1.333 1.333 0 0 0 0.391 0.943l5.803 5.803a1.617 1.617 0 0 0 2.28 0l4.387-4.387a1.617 1.617 0 0 0 0-2.28z"/><circle cx="5" cy="5" r="0.333" fill="currentColor"/>'],
    terminal: ['terminal.svg', '<polyline points="2.667 11.333 6.667 7.333 2.667 3.333"/><line x1="8" x2="13.333" y1="12.667" y2="12.667"/>'],
    trash: ['trash-2.svg', '<path d="M2 4h12"/><path d="M12.667 4v9.333c0 0.667-0.667 1.333-1.333 1.333H4.667c-0.667 0-1.333-0.667-1.333-1.333V4"/><path d="M5.333 4V2.667c0-0.667 0.667-1.333 1.333-1.333h2.667c0.667 0 1.333 0.667 1.333 1.333v1.333"/><line x1="6.667" x2="6.667" y1="7.333" y2="11.333"/><line x1="9.333" x2="9.333" y1="7.333" y2="11.333"/>'],
    trees: ['trees.svg', '<path d="M6.667 6.667v0.133A2 2 0 0 1 5.933 10.667H3.333a2 2 0 0 1-0.667-3.867V6.667a2 2 0 0 1 4 0Z"/><path d="M4.667 10.667v4"/><path d="M8.667 12.667v2"/><path d="M8 12.667h5.533a0.667 0.667 0 0 0 0.467-1.133L12 9.333h0.2a0.667 0.667 0 0 0 0.467-1.133L10.667 6h0.133a0.667 0.667 0 0 0 0.533-1.133L8.667 2l-0.933 1"/>'],
    undo: ['undo-2.svg', '<path d="M6 9.333 2.667 6l3.333-3.333"/><path d="M2.667 6h7a3.667 3.667 0 0 1 3.667 3.667a3.667 3.667 0 0 1-3.667 3.667H7.333"/>'],
    unlink: ['unlink.svg', '<path d="m12.56 8.167 1.147-1.14h-0.013a3.336 3.336 0 0 0-0.08-4.713 3.337 3.337 0 0 0-4.633 0l-1.147 1.14"/><path d="m3.447 7.833-1.14 1.14a3.336 3.336 0 0 0 0.08 4.713 3.337 3.337 0 0 0 4.633 0l1.14-1.14"/><line x1="5.333" x2="5.333" y1="1.333" y2="3.333"/><line x1="1.333" x2="3.333" y1="5.333" y2="5.333"/><line x1="10.667" x2="10.667" y1="12.667" y2="14.667"/><line x1="12.667" x2="14.667" y1="10.667" y2="10.667"/>'],
    user: ['user.svg', '<path d="M12.667 14v-1.333a2.667 2.667 0 0 0-2.667-2.667H6a2.667 2.667 0 0 0-2.667 2.667v1.333"/><circle cx="8" cy="4.667" r="2.667"/>'],
    users: ['users.svg', '<path d="M10.667 14v-1.333a2.667 2.667 0 0 0-2.667-2.667H4a2.667 2.667 0 0 0-2.667 2.667v1.333"/><circle cx="6" cy="4.667" r="2.667"/><path d="M14.667 14v-1.333a2.667 2.667 0 0 0-2-2.58"/><path d="M10.667 2.087a2.667 2.667 0 0 1 0 5.167"/>'],
    wrench: ['wrench.svg', '<path d="M9.8 4.2a0.667 0.667 0 0 0 0 0.933l1.067 1.067a0.667 0.667 0 0 0 0.933 0l2.513-2.513a4 4 0 0 1-5.293 5.293l-4.607 4.607a1.413 1.413 0 0 1-2-2l4.607-4.607a4 4 0 0 1 5.293-5.293l-2.507 2.507z"/>'],
    zap: ['zap.svg', '<path d="M2.667 9.333a0.667 0.667 0 0 1-0.52-1.087l6.6-6.8a0.333 0.333 0 0 1 0.573 0.307l-1.28 4.013A0.667 0.667 0 0 0 8.667 6.667h4.667a0.667 0.667 0 0 1 0.52 1.087l-6.6 6.8a0.333 0.333 0 0 1-0.573-0.307l1.28-4.013A0.667 0.667 0 0 0 7.333 9.333z"/>'],
    zoom: ['search.svg', '<circle cx="7.333" cy="7.333" r="5.333"/><path d="m14 14-2.867-2.867"/>'],
    'zoom-in': ['zoom-in.svg', '<circle cx="7.333" cy="7.333" r="5.333"/><line x1="14" x2="11.1" y1="14" y2="11.1"/><line x1="7.333" x2="7.333" y1="5.333" y2="9.333"/><line x1="5.333" x2="9.333" y1="7.333" y2="7.333"/>'],
    'zoom-out': ['zoom-out.svg', '<circle cx="7.333" cy="7.333" r="5.333"/><line x1="14" x2="11.1" y1="14" y2="11.1"/><line x1="5.333" x2="9.333" y1="7.333" y2="7.333"/>'],
  };
  // lucide:end
  // Original kit artwork on the 16 × 16 grid.
  const OWN = {
    comet: '<path d="M10.5 1 Q11 5 15 5.5 Q11 6 10.5 10 Q10 6 6 5.5 Q10 5 10.5 1Z M6 8 1.5 12.5 M8 10 4 14 M4 6 2 8"/>',
  };
  const PATHS = {
    ...OWN,
    ...Object.fromEntries(Object.entries(LUCIDE).map(([name, [, markup]]) => [name, markup])),
  };
  const OPEN = '<svg class="ui-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';

  const names = () => Object.keys(PATHS).sort();
  const icon = (name) => `${OPEN}${PATHS[name] || ''}</svg>`;
  const sources = () => Object.fromEntries(Object.entries(LUCIDE).map(([name, [file]]) => [name, { lucide: file.replace(/\.svg$/, ''), license: 'ISC' }]));

  const api = {
    icon,
    names,
    sources,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Icons = api;
})(typeof window !== 'undefined' ? window : globalThis);
