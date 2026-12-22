// Matching drivers who have no car with a company's car.
import { AppError } from './domain.js';
import { WAYS } from './signup.js';
import { checkAccepted } from './work-terms.js';

export function createMatching({ platform, fleet }) {
  // Which offers suit what the driver asked for. Someone who asked to be matched takes any.
  const suits = (driver, plan) => !WAYS[driver.onboarding?.kind] || WAYS[driver.onboarding.kind].includes(plan.type);
  const waiting = (d) => !d.hasVehicle && d.rejection !== 'Account deleted' && !fleet.activeContract(d.id)
    && ![...fleet.applications.values()].some((a) => a.driverId === d.id && a.status === 'APPLIED');
  const cars = () => {
    const plans = fleet.openPlans();
    return fleet.freeCars().map((c) => ({
      vehicleId: c.id, plate: fleet.vehicles.get(c.id).plate, name: [c.color, c.make, c.model].filter(Boolean).join(' '),
      vehicleClass: c.vehicleClass, companyName: c.companyName,
      plans: plans.filter((p) => p.companyId === c.companyId).map((p) => ({ planId: p.id, title: p.title, type: p.type })),
    })).filter((c) => c.plans.length);
  };

  return {
    list() {
      return {
        drivers: [...platform.drivers.values()].filter((d) => !d.bot && waiting(d)).map((d) => ({
          id: d.id, name: d.name, verified: d.verified, wants: d.vehicleClass, kind: d.onboarding?.kind ?? 'find_car',
          yearsDriving: d.onboarding?.yearsDriving ?? null, address: d.onboarding?.address ?? '', offered: !!d.onboarding?.proposal,
        })),
        cars: cars(),
      };
    },

    // The desk suggests a car and offer. Nothing is agreed until the driver accepts the terms.
    propose(driverId, { vehicleId, planId }) {
      const d = platform.driver(driverId);
      if (!waiting(d)) throw new AppError(409, 'has_car', 'This driver already has a car or is waiting on a company');
      const car = cars().find((c) => c.vehicleId === vehicleId);
      const plan = fleet.openPlans().find((p) => p.id === planId);
      if (!car || !plan || !car.plans.some((p) => p.planId === planId)) throw new AppError(400, 'bad_match', 'Choose a free car and one of its company’s offers');
      if (!suits(d, plan)) throw new AppError(400, 'bad_match', 'That offer is not the kind of arrangement the driver asked for');
      d.onboarding = { ...(d.onboarding ?? { kind: 'find_car' }), proposal: { vehicleId, planId } };
      fleet.audit.push({ action: 'offered a car to', kind: 'driver', id: driverId, reason: '', detail: `${car.plate} · ${car.companyName} · ${plan.title}`, at: platform.now() });
      return { ok: true };
    },

    answer(driverId, { accept, termsVersion }) {
      const d = platform.driver(driverId);
      const proposal = d.onboarding?.proposal;
      if (!proposal) throw new AppError(404, 'not_found', 'There is no offer waiting for you');
      if (typeof accept !== 'boolean') throw new AppError(400, 'missing_field', 'Accept or decline the offer');
      if (accept) checkAccepted(fleet.plans.get(proposal.planId)?.type, { acceptTerms: true, termsVersion });
      if (accept) fleet.apply(driverId, proposal.planId, true, proposal.vehicleId);
      delete d.onboarding.proposal;
      return { ok: true };
    },

  };
}
