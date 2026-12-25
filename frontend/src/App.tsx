import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import ErrorBoundary from './components/ErrorBoundary';
import { NetworkStatusIndicator } from './components/NetworkStatusIndicator';
import { SubscriptionForm } from './components/SubscriptionForm';
import { TransactionBuilder } from './lib/transaction_builder';
import { TransactionActivityProvider } from './context/TransactionActivityContext';
import { TransactionActivityCenter } from './components/TransactionActivityCenter';

const theme = createTheme({
    palette: {
        mode: 'light',
        primary: {
            main: '#1976D2',
        },
        secondary: {
            main: '#DC004E',
        },
    },
});

function App() {
    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <ErrorBoundary>
                <BrowserRouter>
                    <header className="w-full border-b border-gray-200 px-4 py-2 flex items-center justify-between">
                        <span className="font-semibold text-sm">SorobanPay</span>
                        <NetworkStatusIndicator />
                    </header>
                    <Routes>
                        <Route path="/" element={<SubscriptionForm />} />
                        <Route path="/subscribe" element={<SubscriptionForm />} />
                        <Route path="/transactions" element={<TransactionBuilder />} />
                    </Routes>
                </BrowserRouter>
            </ErrorBoundary>
        </ThemeProvider>
    );
}

export default App;
