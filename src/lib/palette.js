// One colour per session of a case, shared by the timeline and the sessions table.
// Colour-blind-safe hues (Okabe-Ito based); sessions beyond the eighth reuse them in order.
const SESSION_COLOURS = ['#1d8bf0', '#009e73', '#cc79a7', '#e69f00', '#7f6bd6', '#d55e00', '#a6761d', '#7d8793'];

export const sessionColour = (index) => SESSION_COLOURS[index % SESSION_COLOURS.length];
