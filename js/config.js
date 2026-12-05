/* ============================================================
 *  PORTAL CONFIGURATION — the only file you normally edit
 * ============================================================ */
window.CONFIG = {
  /* Paste the Web App URL of your Google Apps Script deployment here (ends with /exec).
     Leave it empty ("") to try the portal in DEMO mode (data stays in this browser only). */
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyhM6280k7YBPhyFeADGSp7MKdFR_9sw3GlXYOyOYGLtQw_TxFmn45f6mZWRnl5GAPs/exec",

  LANGUAGE: 'python',                             /* 'c' or 'python' */
  PORTAL_TITLE: 'Python Programming Lab (26CSC06)',
  STORAGE_PREFIX: 'pyl',                          /* keep different for every portal copy */
  CREDIT: 'Online Lab Portal · Designed & Developed by A SANGEETHA, Asst. Prof., CSE Department, CBIT',

  /* Python runs from the pyodide/ folder of this site. NumPy / Matplotlib are downloaded (once, then cached)
     from this address only when a program imports them: */
  PYODIDE_PACKAGES_URL: 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/',

  AUTOSAVE_SECONDS: 30,
  RUN_TIMEOUT_MS: 10000,
  VERSION: '12051209'
};
