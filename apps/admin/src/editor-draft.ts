/** Drafts contain only editable fields, never resources or server metadata. */
const equal = <T extends object>(a: T, b: T) => {
  const keys = Object.keys(a) as (keyof T)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.is(a[key], b[key]))
  );
};
export class EditorDraft<T extends object> {
  private base: T;
  value: T;
  constructor(
    private identity: string,
    incoming: T,
  ) {
    this.base = { ...incoming };
    this.value = { ...incoming };
  }
  get changed() {
    return !equal(this.base, this.value);
  }
  edit(value: T) {
    this.value = { ...value };
  }
  receive(identity: string, incoming: T) {
    if (this.identity === identity && equal(this.base, incoming)) return false;
    if (this.identity !== identity) this.value = { ...incoming };
    else {
      const merged = { ...incoming };
      for (const key of Object.keys(incoming) as (keyof T)[])
        if (!Object.is(this.value[key], this.base[key]))
          merged[key] = this.value[key];
      this.value = merged;
    }
    this.identity = identity;
    this.base = { ...incoming };
    return true;
  }
  saved(snapshot: Partial<T>) {
    this.base = { ...this.base, ...snapshot };
  }
  discard() {
    this.value = { ...this.base };
  }
}
