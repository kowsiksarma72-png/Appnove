import { useState } from 'react';
import { Shield, Gamepad2, Compass, Camera, Music, Video, BookOpen, Briefcase, Wrench, MessageSquare, Sparkles, Radio } from 'lucide-react';

const CATEGORY_GRADIENTS: Record<string, string> = {
  Security: 'from-slate-800 via-blue-950 to-slate-900',
  Games: 'from-blue-900 via-indigo-950 to-slate-900',
  Photography: 'from-slate-900 via-sky-950 to-indigo-950',
  Video: 'from-indigo-950 via-blue-900 to-slate-900',
  Music: 'from-blue-950 via-slate-900 to-sky-950',
  Productivity: 'from-slate-800 via-slate-900 to-blue-950',
  Business: 'from-slate-900 via-blue-950 to-slate-800',
  Education: 'from-sky-950 via-blue-950 to-slate-900',
  Tools: 'from-slate-800 via-blue-900 to-slate-900',
  'Social Media': 'from-blue-950 via-indigo-950 to-slate-900',
  Lifestyle: 'from-slate-800 via-slate-900 to-sky-950',
  Entertainment: 'from-indigo-950 via-slate-900 to-blue-950',
};

function renderCategoryIcon(category: string, className: string) {
  switch (category) {
    case 'Security':
      return <Shield className={className} />;
    case 'Games':
      return <Gamepad2 className={className} />;
    case 'Photography':
      return <Camera className={className} />;
    case 'Music':
      return <Music className={className} />;
    case 'Video':
      return <Video className={className} />;
    case 'Education':
      return <BookOpen className={className} />;
    case 'Business':
      return <Briefcase className={className} />;
    case 'Tools':
      return <Wrench className={className} />;
    case 'Social Media':
      return <MessageSquare className={className} />;
    case 'Entertainment':
      return <Radio className={className} />;
    case 'Productivity':
      return <Compass className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

export function AppIcon({
  name,
  category,
  iconUrl,
  size = 'md',
}: {
  name: string;
  category: string;
  iconUrl?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const [failed, setFailed] = useState(false);
  const dim =
    size === 'sm'
      ? 'w-10 h-10 rounded-lg'
      : size === 'lg'
        ? 'w-16 h-16 rounded-2xl'
        : size === 'xl'
          ? 'w-20 h-20 rounded-2xl'
          : 'w-12 h-12 rounded-xl';
  const iconDim = size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-7 h-7' : size === 'xl' ? 'w-9 h-9' : 'w-6 h-6';

  if (iconUrl && !failed) {
    return (
      <img
        src={iconUrl}
        alt={`${name} icon`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dim} object-cover shrink-0 border border-slate-200 dark:border-slate-700/70 bg-slate-900`}
      />
    );
  }

  const grad = CATEGORY_GRADIENTS[category] || 'from-slate-800 via-blue-950 to-slate-900';
  return (
    <div
      aria-label={`${name} icon`}
      className={`${dim} shrink-0 bg-gradient-to-br ${grad} border border-slate-700/50 flex items-center justify-center text-blue-300`}
    >
      {renderCategoryIcon(category, iconDim)}
    </div>
  );
}
