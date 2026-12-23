// A picture of the window, for a person to look at. Chromium's compositor can refuse one ("UnknownVizError") while the
// computer is busy; it is asked again, and a window that never gives one fails the check.
module.exports = async (win, tries = 6) => {
  for (let i = 1; ; i += 1) {
    try { return await win.webContents.capturePage(); } catch (err) { if (i >= tries) throw err; await new Promise((r) => { setTimeout(r, 400 * i); }); }
  }
};
