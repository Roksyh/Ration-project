import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Story } from './Story';
import { Planner } from './Planner';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Story />
    <Planner />
  </StrictMode>,
);
