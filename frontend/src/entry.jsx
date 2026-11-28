import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClassicApp } from './main';
import ResearchApp from './ResearchApp';

createRoot(document.getElementById('root')).render(
  window.location.pathname === '/classic' ? <ClassicApp /> : <ResearchApp />
);
