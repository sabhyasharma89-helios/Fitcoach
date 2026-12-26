import { Link, useParams } from 'react-router-dom';
import { CATALOG_BY_KEY } from '../data/catalog';
import { ExerciseCard } from '../components/ExerciseCard';
import { PageHead } from '../components/ui';

export default function ExercisePage() {
  const { key = '' } = useParams();
  const ex = CATALOG_BY_KEY[key];
  if (!ex) return <p className="text-muted">Unknown exercise.</p>;
  return (
    <div className="space-y-4">
      <PageHead title={ex.name} back="/move" />
      <ExerciseCard exerciseKey={key} />
      <Link to="/library" className="block text-sm text-accent">
        All exercises
      </Link>
    </div>
  );
}
