(() => {
  let currentPath = `${location.pathname}${location.search}`;
  let currentHash = location.hash;
  window.addEventListener("popstate", () => {
    const nextPath = `${location.pathname}${location.search}`;
    const nextHash = location.hash;
    const isHashOnly = nextPath === currentPath && nextHash !== currentHash;
    currentPath = nextPath;
    currentHash = nextHash;
    if (!isHashOnly) {
      location.reload();
    }
  });
})();
