export interface MyLocationVolcanoZone {
  name: string;
  remark: string;
  indga: number | null;
}

export interface MyLocationGroundMovementZone {
  level: string;
  description: string;
  region: string;
}

export interface MyLocationEarthquakeZone {
  zoneClass: string;
  intensityDescription: string;
}

export interface MyLocationTsunamiZone {
  zoneClass: string;
  description: string;
}

export interface GeohazardLocationAudit {
  provinsi: string | null;
  kabKota: string | null;
  volcano: MyLocationVolcanoZone | null;
  groundMovement: MyLocationGroundMovementZone | null;
  earthquake: MyLocationEarthquakeZone | null;
  tsunami: MyLocationTsunamiZone | null;
  checkedAt: string;
  attribution: string;
}
