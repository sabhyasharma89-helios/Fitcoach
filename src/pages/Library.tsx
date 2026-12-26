import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CATALOG } from '../data/catalog';
import { resolveExercise } from '../data/exerciseDb';
import { PageHead, Segmented } from '../components/ui';

export default function Library() {
  const [loc, setLoc] = useState<'gym' | 'home'>('home');
  const list = CATALOG.filter((c) => c.locations.includes(loc) && c.pattern !== 'warmup' && c.pattern !== 'cooldown');
  return (
    <div className="space-y-4">
      <PageHead title="All exercises" back="/move" />
      <Segmented
        name="Location"
        options={[
          { value: 'home', label: 'Home, only a mat' },
          { value: 'gym', label: 'Gym' },
        ]}
        value={loc}
        onChange={setLoc}
      />
      <ul className="grid grid-cols-2 gap-3">
        {list.map((c) => {
          const r = resolveExercise(c.key);
          return (
            <li key={c.key}>
              <Link to={`/exercise/${c.key}`} className="card press block overflow-hidden">
                <img src={r.imageUrls[0]} alt="" loading="lazy" className="aspect-[4/3] w-full bg-white object-contain" />
                <div className="p-2 text-sm font-medium">{c.name}</div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
