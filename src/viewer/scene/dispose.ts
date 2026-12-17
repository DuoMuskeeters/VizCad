/** Frees GPU-side resources of an object tree (every close of the viewer; docs/11 §6 "Dispose"). Shared ones once. */
import { BufferGeometry, Material, type Object3D } from 'three'

export const disposeObject = (root: Object3D) => {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  root.traverse((object) => {
    if ('geometry' in object && object.geometry instanceof BufferGeometry) geometries.add(object.geometry)
    if ('material' in object) {
      const material = object.material
      if (Array.isArray(material)) material.forEach((m) => { if (m instanceof Material) materials.add(m) })
      else if (material instanceof Material) materials.add(material)
    }
  })
  geometries.forEach((g) => g.dispose())
  materials.forEach((m) => m.dispose())
  root.removeFromParent()
  return { geometries: geometries.size, materials: materials.size }
}
