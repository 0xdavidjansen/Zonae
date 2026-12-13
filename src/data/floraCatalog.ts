import type { EncyclopediaGroup } from '../types/plant';

export interface EncyclopediaGroupMeta {
  id: EncyclopediaGroup;
  label: string;
  shortLabel: string;
  description: string;
}

export const ENCYCLOPEDIA_GROUPS: EncyclopediaGroupMeta[] = [
  {
    id: 'trees',
    label: 'Trees',
    shortLabel: 'Trees',
    description: 'Forest canopy, ornamental, and iconic heritage trees worldwide',
  },
  {
    id: 'proteas',
    label: 'Proteas & Fynbos',
    shortLabel: 'Proteas',
    description: 'Cape Floristic proteas, pincushions, conebushes, and restios',
  },
  {
    id: 'succulents',
    label: 'Succulents & Cacti',
    shortLabel: 'Succulents',
    description: 'Aloes, agaves, cacti, and arid water-storing specialists',
  },
  {
    id: 'shrubs',
    label: 'Shrubs & Climbers',
    shortLabel: 'Shrubs',
    description: 'Flowering garden shrubs, woody hedges, and scrambling vines',
  },
  {
    id: 'perennials',
    label: 'Perennials & Bulbs',
    shortLabel: 'Perennials',
    description: 'Herbaceous blooms, lilies, bulbs, and tropical foliage',
  },
  {
    id: 'fruits',
    label: 'Fruit & Nut Trees',
    shortLabel: 'Fruits',
    description: 'Orchard classics, subtropical fruits, coffee, cacao, and palms',
  },
  {
    id: 'herbs',
    label: 'Herbs & Teas',
    shortLabel: 'Herbs',
    description: 'Culinary aromatics, herbal infusions, and garden companions',
  },
];
