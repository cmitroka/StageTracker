import { createBrowserRouter } from 'react-router-dom';
import { GridPage } from './pages/GridPage';
import { JobPage } from './pages/JobPage';

export const router = createBrowserRouter([
  { path: '/', element: <GridPage /> },
  { path: '/jobs/:id', element: <JobPage /> },
]);
