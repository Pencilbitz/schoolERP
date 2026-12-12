import { BookOpen, CircleAlert, HandCoins, ReceiptText } from '@/components/icons';
import { TaskCards } from '@/components/shared/task-cards';

const tasks = [
  { href: '/fees/collect', title: 'Collect fees', description: 'Find a student and record a payment.', icon: HandCoins, primary: true },
  { href: '/fees/collection', title: 'Find a receipt', description: 'Find and print a receipt for a payment.', icon: ReceiptText },
  { href: '/fees/dues', title: 'Check unpaid fees', description: 'See who still needs to pay.', icon: CircleAlert },
  { href: '/fees/daybook', title: 'Check daily payments', description: 'See payments for a day in the Day Book.', icon: BookOpen },
];

export function FeeTaskCards() {
  return <TaskCards label="Common fee tasks" tasks={tasks} />;
}
