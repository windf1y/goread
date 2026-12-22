import { lazy, Suspense } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { GlobalSpinner, SiteLayout } from './components/Layout';
import { Toasts } from './components/Toasts';
import { BookDetailPage } from './pages/BookDetailPage';
import { LibraryPage } from './pages/LibraryPage';
import { NotesPage } from './pages/NotesPage';
import { StatsPage } from './pages/StatsPage';

const ReaderPage = lazy(() => import('./pages/ReaderPage').then((module) => ({ default: module.ReaderPage })));

function NotFoundPage() {
  return (
    <div className="state-card notfound-state">
      <div className="state-icon">
        <Compass size={28} />
      </div>
      <div className="eyebrow">LOST PAGE · 404</div>
      <h2>这一页不在书里</h2>
      <p>你访问的页面可能已经移动，或者从未存在。回到书架，继续读刚才的故事吧。</p>
      <Link to="/" className="btn btn-primary">
        <ArrowLeft size={16} /> 回到我的书架
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <>
      <Suspense
        fallback={
          <div className="reader-boot">
            <GlobalSpinner label="正在打开阅读器…" />
          </div>
        }
      >
        <Routes>
          <Route path="/read/:id" element={<ReaderPage />} />
          <Route element={<SiteLayout />}>
            <Route path="/" element={<LibraryPage />} />
            <Route path="/book/:id" element={<BookDetailPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
      <Toasts />
    </>
  );
}
