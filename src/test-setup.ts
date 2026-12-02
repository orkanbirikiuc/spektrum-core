// jsdom lays nothing out, and its Range lacks the calls CodeMirror measures
// text with. Empty answers let a view measure itself in tests.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
