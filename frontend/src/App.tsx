import { lang, changeLanguage, Language } from './i18n';
import { lazy, Suspense, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_FILTERS, GlobalFilters } from './api/client';
import { LoadingSkeleton } from './components/UiBlocks';
import { Layout } from './components/Layout';
import { OverviewPage } from './pages/OverviewPage';
const AccidentsPage = lazy(() => import('./pages/AccidentsPage').then((m) => ({ default: m.AccidentsPage })));
const LocationsPage = lazy(() => import('./pages/LocationsPage').then((m) => ({ default: m.LocationsPage })));
const TimeAnalysisPage = lazy(() =>
  import('./pages/TimeAnalysisPage').then((m) => ({ default: m.TimeAnalysisPage })),
);
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));
const PredictPage = lazy(() => import('./pages/PredictPage').then((m) => ({ default: m.PredictPage })));
const SimulationPage = lazy(() =>
  import('./pages/SimulationPage').then((m) => ({ default: m.SimulationPage })),
);
const DataQualityPage = lazy(() =>
  import('./pages/DataQualityPage').then((m) => ({ default: m.DataQualityPage })),
);
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));

const makeClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchOnWindowFocus: false,
      },
    },
  });

export default function App() {
  const [filters, setFilters] = useState<GlobalFilters>(DEFAULT_FILTERS);

  const [client, setClient] = useState(makeClient);
  function switchLanguage(value: Language) {
    changeLanguage(value);
    setClient(makeClient());
  }
  return (
    <QueryClientProvider key={lang} client={client}>
      <BrowserRouter>
        <Layout switchLanguage={switchLanguage} filters={filters} setFilters={setFilters}>
          <Suspense fallback={<LoadingSkeleton />}>
            <Routes>
              <Route
                path="/"
                element={
                  <OverviewPage
                    filters={filters}
                    onSelectDepartment={(dep) => setFilters((f) => ({ ...f, dep_code: dep, com_code: '' }))}
                  />
                }
              />
              <Route path="/accidents" element={<AccidentsPage filters={filters} />} />
              <Route
                path="/locations"
                element={<LocationsPage filters={filters} setFilters={setFilters} />}
              />
              <Route path="/time" element={<TimeAnalysisPage filters={filters} />} />
              <Route path="/map" element={<MapPage filters={filters} setFilters={setFilters} />} />
              <Route path="/predict" element={<PredictPage filters={filters} />} />
              <Route path="/simulation" element={<SimulationPage filters={filters} />} />
              <Route path="/data" element={<DataQualityPage />} />
              <Route path="/reports" element={<ReportsPage filters={filters} />} />
              <Route path="/about" element={<AboutPage />} />
            </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
