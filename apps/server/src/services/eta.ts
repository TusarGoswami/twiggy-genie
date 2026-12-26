const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function getDeliverySpeedKmh(): number {
  const raw = Number(process.env.DELIVERY_SPEED_KMH ?? 20);
  return Number.isFinite(raw) && raw > 0 ? raw : 20;
}

export function calculateEtaMinutes(params: {
  prepMinutes: number;
  userLat: number;
  userLng: number;
  restaurantLat: number;
  restaurantLng: number;
  speedKmh?: number;
}): number {
  const speed = params.speedKmh ?? getDeliverySpeedKmh();
  const distanceKm = haversineDistanceKm(
    params.userLat,
    params.userLng,
    params.restaurantLat,
    params.restaurantLng,
  );
  const travelMinutes = (distanceKm / speed) * 60;
  return Math.round(params.prepMinutes + travelMinutes);
}

export function isEnforceOpenHoursEnabled(): boolean {
  return process.env.ENFORCE_OPEN_HOURS === "true";
}

export function isWithinOpenHours(
  openHours: string,
  now: Date = new Date(),
): boolean {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours.trim());
  if (!match) return true;

  const startMin = Number(match[1]) * 60 + Number(match[2]);
  const endMin = Number(match[3]) * 60 + Number(match[4]);

  // Convert UTC to IST (UTC+5:30) for Indian restaurant hours
  const istMs = now.getTime() + 330 * 60 * 1000;
  const istDate = new Date(istMs);
  const currentMin = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();

  if (startMin <= endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

export function isRestaurantAcceptingOrders(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date(),
): boolean {
  if (!restaurant.isOpen) return false;
  if (isEnforceOpenHoursEnabled()) {
    return isWithinOpenHours(restaurant.openHours, now);
  }
  return true;
}
