/**
 * The page takes three.js from a CDN, which tests cannot do. This stands in for it: it draws nothing and records
 * everything a renderer asks for, so that two builds of a pet can be compared.
 */
const num = (n) => Math.round(n * 1e6) / 1e6;
const list = (v) => [...v].map(num);

class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
  set(x, y, z) { Object.assign(this, { x, y, z }); return this; }
  setScalar(n) { return this.set(n, n, n); }
  applyMatrix4(m) { return m.apply(this); }
  toArray() { return list([this.x, this.y, this.z]); }
}
class Matrix4 {
  set(...rows) { this.rows = rows; return this; }
  makeRotationFromEuler(e) { this.euler = list([e.x, e.y, e.z]); return this; }
  /** Only the plain matrices move points; a rotation by angles is recorded on the geometry. */
  apply(v) {
    const r = this.rows;
    return v.set(r[0] * v.x + r[1] * v.y + r[2] * v.z, r[4] * v.x + r[5] * v.y + r[6] * v.z, r[8] * v.x + r[9] * v.y + r[10] * v.z);
  }
}
class Geometry {
  constructor(kind, args, height) {
    this.log = [[kind, args]];
    const ys = [-height / 2, -height / 4, height / 4, height / 2];
    this.attributes = { position: { count: ys.length, getY: (i) => ys[i] } };
  }
  setAttribute(name, a) { this.log.push([name, list(a.array)]); return this; }
  applyMatrix4(m) { this.log.push(["matrix", m.euler || m.rows]); return this; }
  translate(x, y, z) { this.log.push(["translate", list([x, y, z])]); return this; }
  dispose() {}
}
class Object3D {
  constructor() {
    Object.assign(this, { name: "", children: [], visible: true, position: new Vector3(), scale: new Vector3(1, 1, 1), rotation: new Vector3() });
    this.quaternion = { setFromRotationMatrix: (m) => { this.stood = m; } };
  }
  add(...c) { this.children.push(...c); return this; }
  remove(c) { this.children = this.children.filter((k) => k !== c); return this; }
  getObjectByName(n) { return this.name === n ? this : this.children.map((c) => c.getObjectByName(n)).find(Boolean); }
  clone() {
    const c = new this.constructor(this.geometry, this.material);
    Object.assign(c, { name: this.name, visible: this.visible, children: this.children.map((k) => k.clone()) });
    for (const k of ["position", "scale", "rotation"]) c[k].set(this[k].x, this[k].y, this[k].z);
    return c;
  }
}
class Mesh extends Object3D {
  constructor(geometry, material) { super(); Object.assign(this, { geometry, material }); }
}
class Material { constructor(options = {}) { this.options = options; } }

export const T = {
  Vector2: class { constructor(x, y) { Object.assign(this, { x, y }); } },
  Vector3, Matrix4, Mesh, Group: Object3D,
  Euler: class { constructor(x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }); } },
  Color: class {
    constructor(hex) { [this.r, this.g, this.b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); }
  },
  Shape: class { constructor(points) { this.points = points.map((p) => list([p.x, p.y])); } },
  ExtrudeGeometry: class extends Geometry { constructor(shape, o) { super("extrude", [shape.points, o], 1); } },
  SphereGeometry: class extends Geometry { constructor(...a) { super("sphere", a, 2); } },
  Float32BufferAttribute: class { constructor(array) { this.array = array; } },
  MeshStandardMaterial: class extends Material {},
  MeshBasicMaterial: class extends Material {},
};
export const RoundedBoxGeometry = class extends Geometry { constructor(...a) { super("box", list(a), a[1]); } };
export const mergeGeometries = (all) => ({ merged: all.map((g) => g.log), dispose() {} });

/** Everything a built model is made of, in words that can be compared. */
export function describe(o) {
  return {
    name: o.name, at: o.position.toArray(), scale: o.scale.toArray(),
    ...(o.geometry ? { geometry: o.geometry.merged || o.geometry.log, material: o.material.options } : {}),
    children: o.children.map(describe),
  };
}
