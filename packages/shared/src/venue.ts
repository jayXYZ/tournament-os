export function formatVenue(venue: {
  name: string;
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}) {
  const region = [venue.region, venue.postalCode].filter(Boolean).join(" ");
  return [venue.name, venue.street, venue.city, region, venue.country]
    .filter(Boolean)
    .join(", ");
}

export function normalizeCity(value: string) {
  return value.trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();
}
