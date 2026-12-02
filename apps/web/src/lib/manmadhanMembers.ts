export interface ManMadhanMemberProfile {
  id: number;
  manmadhan_id: string;
  manmadhan_name: string;
  real_name: string;
  email: string;
  tier: 'Sovereign' | 'Regent' | 'Elite';
  roles: string[];
}

export const MANMADHAN_ORGANIZATION = 'ManMadhan Production';

export const MANMADHAN_MEMBERS: ManMadhanMemberProfile[] = [
  {
    id: 1,
    manmadhan_id: 'MM1107',
    manmadhan_name: 'Sovereign Hemanth',
    real_name: 'Hemanth M',
    email: 'hemanthmm1107@gmail.com',
    tier: 'Sovereign',
    roles: ['CEO', 'Founder'],
  },
  {
    id: 2,
    manmadhan_id: 'SS0778',
    manmadhan_name: 'Regent Shriram',
    real_name: 'Shriram S',
    email: 'shriramss0778@gmail.com',
    tier: 'Regent',
    roles: ['CO-CEO', 'CO-Founder', 'Member'],
  },
  {
    id: 3,
    manmadhan_id: 'TN0813',
    manmadhan_name: 'Regent Hari Narayan',
    real_name: 'Hari Narayanan',
    email: 'harishtn813@gmail.com',
    tier: 'Regent',
    roles: ['CO-CEO', 'CO-Founder', 'Member'],
  },
  {
    id: 4,
    manmadhan_id: 'MK1603',
    manmadhan_name: 'Regent Sai Krishnan',
    real_name: 'Sai Krishnan S',
    email: 'saikrishnanmk1603@gmail.com',
    tier: 'Regent',
    roles: ['CO-CEO', 'CO-Founder', 'Member', 'Manager'],
  },
  {
    id: 5,
    manmadhan_id: 'AE2358',
    manmadhan_name: 'Elite Gajesh',
    real_name: 'Gajesh',
    email: 'gajeshae2358@gmail.com',
    tier: 'Elite',
    roles: ['Member'],
  },
  {
    id: 6,
    manmadhan_id: 'SM1207',
    manmadhan_name: 'Elite Jeyutheesh',
    real_name: 'Jeyutheesh S',
    email: 'jeyutheeshsm1207@gmail.com',
    tier: 'Elite',
    roles: ['Member'],
  },
];

export function findManMadhanMemberByEmail(email?: string | null): ManMadhanMemberProfile | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  return MANMADHAN_MEMBERS.find((m) => m.email.toLowerCase() === normalized) || null;
}
