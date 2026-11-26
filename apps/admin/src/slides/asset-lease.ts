export function assetLease(dispose: () => void) {
  let references = 0;
  let released = false;
  return {
    retain() {
      if (released && references === 0) return () => {};
      references++;
      let retained = true;
      return () => {
        if (!retained) return;
        retained = false;
        if (--references === 0 && released) dispose();
      };
    },
    release() {
      if (released) return;
      released = true;
      if (references === 0) dispose();
    },
  };
}
