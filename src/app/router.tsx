import { createHashRouter, RouterProvider } from 'react-router-dom';
import { AchievementsPage } from '../pages/AchievementsPage';
import { GamePage } from '../pages/GamePage';
import { LobbyPage } from '../pages/LobbyPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { AppLayout } from './layout/AppLayout';

const router = createHashRouter([
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <LobbyPage /> },
      { path: 'games/:gameId', element: <GamePage /> },
      { path: 'achievements', element: <AchievementsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
