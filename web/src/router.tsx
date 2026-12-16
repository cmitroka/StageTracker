import { createBrowserRouter } from 'react-router-dom';
import { ArchivedPage } from './pages/ArchivedPage';
import { GridPage } from './pages/GridPage';
import { JobPage } from './pages/JobPage';

export const router = createBrowserRouter([
  { path: '/', element: <GridPage /> },
  { path: '/archived', element: <ArchivedPage /> },
  { path: '/jobs/:id', element: <JobPage /> },
]);
