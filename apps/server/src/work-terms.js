// The standard terms for renting a company's car and for paying towards owning one.
// They describe what this system really does. A company's own offer adds the figures and says who
// pays for fuel, repairs and insurance. Change the version whenever a word changes, and keep the
// old text under its version: people are held to what they accepted.
import { AppError } from './domain.js';

// The date, then a number when there is more than one change on a day. The text of 2026-12-22 is in
// commit 53ce673 and that of 2026-12-22.2 in commit beee4ac.
const VERSION = '2026-12-22.3';

const SAME = {
  before: ['Before you start', [
    'You need a valid driver’s licence, a NIN, a photo of yourself and a guarantor the company can reach.',
    'Junction checks your identity first. The company then decides whether to give you its car. Being checked by Junction does not mean the company must accept you.',
    'The company has 3 days to answer once Junction has checked you. If it does not, your application closes and you can apply for another car.',
    'Your offer shows the amounts and the company’s own conditions. They are fixed when you accept. The company cannot change them for you afterwards.',
    'The company sees your home address and your guarantor’s name and phone number.',
  ]],
  car: ['Looking after the car', [
    'Only you may drive it. Do not lend it, rent it out, sell it or use it as security for a loan.',
    'Before you take the car, look at it with the company. The company can record the odometer, the condition and photos in Junction. Agree to the record only if it is right. If it is not, say so there and add your own photos.',
    'The same is done when you give the car back.',
    'Your offer says who pays for fuel, servicing, repairs, tyres and insurance. If it does not say, ask before you accept.',
    'Do not drive a car that has no valid insurance, papers or roadworthiness certificate.',
  ]],
  trouble: ['Accidents, theft and faults', [
    'If anyone is hurt or in danger, call 112 first.',
    'Tell the company as soon as you can, and report theft or an accident to the police.',
    'Do not arrange repairs in the company’s name unless the company agrees.',
  ]],
  care: ['Cars run by Junction', [
    'Some companies ask Junction to run their cars. Your offer and “My car” show if yours is one of them. This part is only for those cars.',
    'Junction arranges the insurance, servicing and repairs. Give us the odometer reading when we ask, and take the car to the workshop on the day we book.',
    'After an accident, tell us in the app the same day if you can: where, when, who was hurt, the other car, and photos. If someone is hurt, go to the nearest police station within 24 hours with the insurance details.',
    'Do not drive a car we have marked as not safe, not insured, or in the workshop. No rent or instalment is added for that time.',
    'If you caused the damage, we may ask you to pay the part the insurer does not pay, or the repair. We tell you the amount and the reason, and you can ask our team to look at it again.',
    'If the insurer says the car cannot be repaired, your agreement ends. On drive to own, we tell you what part of the insurer’s money is yours and why.',
  ]],
  fees: ['Junction’s fees', [
    'Junction takes its usual commission on each trip. This is separate from what you pay the company.',
    'Your payments go to the company, not to Junction. Pay only into an account the company has confirmed, and keep every receipt.',
    'The company records each payment. You can see what was charged, what you paid and what you owe under “My car plan”.',
  ]],
  help: ['If you disagree', [
    'Speak to the company first. If it turns down a payment you made, does not answer within 3 days, settles your deposit wrongly, or is late with the papers of a car you have paid for, ask our team under “My car plan”.',
    'We look at what both sides say and decide whether a payment counts as paid in Junction, or how much of a deposit should go back. We tell both sides why.',
    'Our decision changes the record in Junction. The money itself is still between you and the company.',
    'These terms do not take away any right the law gives you.',
  ]],
};
const section = ([title, points]) => ({ title, points });

const TERMS = {
  rent_to_drive: {
    title: 'Rent to drive',
    lead: 'You rent a company’s car for a fixed amount each day or week and keep what you earn above it. The car stays the company’s.',
    glance: [['You pay', 'A deposit, then rent every day or week'], ['You keep', 'Your fares, less Junction’s fees and the rent'], ['Who owns the car', 'The company, always']],
    sections: [
      section(SAME.before),
      { title: 'Deposit and rent', points: [
        'You pay the deposit to the company before you collect the car. It is not rent.',
        'Your offer must say when the deposit comes back and what can be taken from it. If it does not, ask before you accept.',
        'When the rental ends, the company records what it sends back to you, what it uses for unpaid rent and what it keeps, with the reason.',
        'Rent starts on the day you are given the car. The first day’s or week’s rent is due that day.',
        'Rent is charged for every day or week you hold the car, including days you do not drive. The one exception is under “Cars run by Junction”.',
      ] },
      { title: 'If you fall behind', points: [
        'Rent you have not paid shows as money you owe the company. Junction adds no interest or late fee.',
        'Talk to the company early. It can end the rental and take the car back.',
      ] },
      section(SAME.car), section(SAME.trouble), section(SAME.care),
      { title: 'Ending the rental', points: [
        'You can stop by telling the company and giving the car back. The company can also end the rental. Your offer says how much notice is needed.',
        'Rent stops when the company closes the rental in Junction, so ask for that when you return the car.',
        'You still owe any rent up to that day. You go offline until you have another car.',
      ] },
      section(SAME.fees), section(SAME.help),
    ],
  },
  drive_to_own: {
    title: 'Drive to own',
    lead: 'You pay a fixed total price for a company’s car over time while you drive it. When the full price is paid, the car is yours.',
    glance: [['You pay', 'A deposit, then the same amount every day or week'], ['You keep', 'Your fares, less Junction’s fees and each payment'], ['Who owns the car', 'The company until the last payment, then you']],
    sections: [
      section(SAME.before),
      { title: 'Price and payments', points: [
        'Your offer shows the total price. It does not go up later.',
        'You pay the deposit before you collect the car. It counts towards the total price.',
        'The first day’s or week’s payment is due on the day you are given the car. After that, one is due every day or week, including days you do not drive. The one exception is under “Cars run by Junction”.',
        'You may pay early. Nothing is charged beyond the total price.',
      ] },
      { title: 'Becoming the owner', points: [
        'Until the full price is paid, the car belongs to the company and you may not sell it or change its papers.',
        'When the last payment is recorded, Junction marks the car as yours and the payments stop. You can keep driving.',
        'The company then has 14 days to give you the original papers, the signed change of ownership and every key, and to take off any tracker.',
        'Check them, then sign for them under “My car plan”. Do not sign for anything you have not received.',
        'If they are late or something is missing, ask our team there.',
        'Register the car and insure it in your own name, then send us both papers. Your offer says who pays the registration cost.',
      ] },
      { title: 'If you fall behind', points: [
        'Payments you miss show as money you owe the company. Junction adds no interest or late fee.',
        'Talk to the company early. It can end the agreement and take the car back before the full price is paid.',
      ] },
      { title: 'Ending before the car is yours', points: [
        'If the agreement ends early, the car goes back to the company.',
        'Your offer must say whether any of the money you have paid comes back to you. If it does not, ask before you accept. Junction does not decide this.',
        'Ask the company for a written list of what you paid and what was due. The same figures are in your statement.',
      ] },
      section(SAME.car), section(SAME.trouble), section(SAME.care), section(SAME.fees), section(SAME.help),
    ],
  },
};

export const workTerms = () => ({ version: VERSION, types: TERMS });
export const termsVersion = (type) => (Object.hasOwn(TERMS, type) ? VERSION : null);

// The driver must have been shown the terms now in force, not an older page left open.
export function checkAccepted(type, { acceptTerms, termsVersion: seen }) {
  if (acceptTerms !== true) throw new AppError(400, 'terms', 'Accept the terms to apply');
  const now = termsVersion(type);
  if (now && seen !== now) throw new AppError(409, 'terms_changed', 'The terms have changed. Read them again before you accept.');
}
