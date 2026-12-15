// Storage that never throws. Sandboxed frames, private browsing and file:// pages can refuse
// localStorage/sessionStorage; settings then live in memory for the visit.
function open(kind) {
  try {
    const s = window[kind];
    s.setItem('__ft', '1'); s.removeItem('__ft');
    return s;
  } catch { return null; }
}

function make(kind) {
  const s = open(kind);
  const mem = new Map();
  return {
    get(k, def = null) {
      try { const v = s ? s.getItem(k) : mem.get(k); return v == null ? def : v; } catch { return def; }
    },
    set(k, v) {
      try { if (s) s.setItem(k, String(v)); else mem.set(k, String(v)); } catch { mem.set(k, String(v)); }
    },
  };
}

export const local = make('localStorage');
export const session = make('sessionStorage');
