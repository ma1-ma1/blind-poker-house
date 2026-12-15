import { HomePage } from './home/HomePage';
import { tableIdFromPath } from './table/state';
import { TablePage } from './table/TablePage';

export function App() {
  const tableId = tableIdFromPath(window.location.pathname);
  return tableId === null ? <HomePage /> : <TablePage tableId={tableId} />;
}
