export const terrainPilotPath = '/route-map/terrain/tomsk/';

export function isTerrainPilotTile(file: string): boolean {
  return /^(?:12|13)\/\d{4}\/\d{4}\.png$/.test(file);
}
