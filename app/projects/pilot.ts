import type { Publication } from '../workflow.ts';
import type { ProjectConfig } from './types.ts';

const publications: Publication[] = [
  { id: 'prices', title: 'What a week of groceries really costs', channel: 'YouTube', format: 'Video essay', status: 'in_review', date: '2026-11-23', body: 'Follow a weekly grocery basket across three cities. Show the receipt, explain the method, and distinguish national averages from local prices.' },
  { id: 'rent', title: 'The price of renting in three cities', channel: 'Instagram', format: 'Carousel', status: 'draft', date: '2026-11-25', body: 'Compare like-for-like rentals in Moscow, Kazan, and Yekaterinburg. Include utilities and show the date of each listing.' },
  { id: 'budget', title: 'Where the monthly budget goes', channel: 'Newsletter', format: 'Deep dive', status: 'in_review', date: '2026-11-27', body: 'Break down a sample household budget into housing, groceries, transport, and savings. Label all figures as illustrative.' },
  { id: 'transport', title: 'The cost of getting to work', channel: 'Instagram', format: 'Carousel', status: 'draft', date: '2026-11-30', body: 'Compare monthly transit passes and commuting frequency. Document any regional discounts.' },
  { id: 'method', title: 'How we track the cost of living', channel: 'Newsletter', format: 'Field notes', status: 'in_review', date: '2026-11-18', body: 'Introduce the basket of goods, sourcing standards, and how the team checks comparable units.' },
];

const tasks = [
  { title: 'Fact-check grocery receipts', owner: 'Research Desk', date: '2026-11-23', publication: 'prices' },
  { title: 'Review carousel copy', owner: 'Editorial Desk', date: '2026-11-25', publication: 'rent' },
  { title: 'Check newsletter layout', owner: 'Creative Desk', date: '2026-11-27', publication: 'budget' },
];

export const pilot: ProjectConfig = {
  id: 'russia-real-cost',
  name: 'Russia: The Real Cost',
  brandVoice: {
    voice: 'Curious, precise, and plainspoken. Explain what a number measures before drawing conclusions.',
    evidence: 'Record the date, location, and source. Label illustrative numbers and separate them from observed prices.',
  },
  audience: 'Readers who want to understand everyday costs and how they vary across regions.',
  channels: ['Threads', 'Instagram', 'YouTube', 'Newsletter'],
  tasks,
  publications,
};
