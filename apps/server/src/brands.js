// Whose colours a car wears on the map. Cars we manage, and cars supplied by dealers, carry our
// brand. A fleet company's cars carry its own. A driver with their own car carries none.
const PALETTE = ['#1f5fbf', '#0f8a7a', '#7a3fb5', '#d9661f', '#c0302b', '#f2c014'];
export const HOUSE = { name: 'Junction', color: '#c6f432', letters: 'J' };

const defaultColour = (id) => PALETTE[[...String(id)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % PALETTE.length];
const letters = (name) => String(name).replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const brand = (id, name, chosen = {}) => ({ name, color: chosen.color ?? defaultColour(id), letters: letters(name) });

export function companyBrand(company) {
  // Cars from dealers and private owners are looked after under our own brand.
  if (company.type === 'dealer' || company.type === 'private_owner') return HOUSE;
  const logo = company.brand?.logo;
  return { ...brand(company.id, company.name, company.brand), ...(logo && { logo: `/v1/brands/${company.id}/logo?v=${logo.id}` }) };
}

export function brandOf(driver, { platform, fleet, managed }) {
  if (managed.isManagedDriver(driver.id)) return HOUSE;
  const contract = fleet.activeContract(driver.id);
  if (contract) {
    const company = fleet.companies.get(contract.companyId);
    return company ? companyBrand(company) : null;
  }
  if (driver.onboarding?.kind === 'own') return null;
  if (driver.care) return HOUSE; // demo stand-in for a car under our management
  const partner = driver.partnerId ? platform.partners[driver.partnerId] : null;
  return partner ? brand(driver.partnerId, partner.name, partner.brand) : null;
}
