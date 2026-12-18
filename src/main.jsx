import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { FactoryProvider } from './logic/factory.jsx'
import './styles.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <FactoryProvider>
      <App />
    </FactoryProvider>
  </React.StrictMode>
)
