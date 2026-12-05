declare module 'vt-pbf' {
  export function fromGeojsonVt(
    layers: Record<string, unknown>,
    options?: { version?: number; extent?: number },
  ): Uint8Array;
  const vtPbf: {
    fromGeojsonVt: typeof fromGeojsonVt;
  };
  export default vtPbf;
}
