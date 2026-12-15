import { getCategory } from '../games/categories';

interface CategoryTagsProps {
  categories: string[];
  tone?: 'default' | 'onImage';
  className?: string;
}

export function CategoryTags({ categories, tone = 'default', className = '' }: CategoryTagsProps) {
  const pill =
    tone === 'onImage'
      ? 'bg-black/45 text-white backdrop-blur-sm ring-1 ring-white/15'
      : 'bg-accent/10 text-accent ring-1 ring-accent/20';
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {categories.map((id) => {
        const category = getCategory(id);
        return (
          <span
            key={id}
            title={category ? category.name : id}
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${pill}`}
          >
            {category ? category.label : id}
          </span>
        );
      })}
    </div>
  );
}
