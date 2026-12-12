import { redirect } from 'next/navigation';

export default function TransactionsRedirect() {
  redirect('/inventory/my-transactions');
}
