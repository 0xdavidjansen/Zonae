import { useState } from 'react';
import { ChevronDown, ChevronRight, GitBranch, Loader2, X } from 'lucide-react';
import {
  LAND_PLANT_DIVISIONS,
  PLANTAE_ROOT_TAXON,
  fetchBotanicalChildren,
  type BotanicalRank,
  type BotanicalTaxonNode,
} from '../services/globalFloraApi';

interface BotanicalTaxonomyTreeProps {
  selectedTaxon: BotanicalTaxonNode;
  onSelectTaxon: (taxon: BotanicalTaxonNode) => void;
}

interface BranchState {
  items: BotanicalTaxonNode[];
  total: number;
  page: number;
  hasMore: boolean;
  loading: boolean;
  error?: string;
}

const RANK_LABELS: Record<BotanicalRank, string> = {
  kingdom: 'Kingdom',
  phylum: 'Phylum',
  subphylum: 'Division',
  class: 'Class',
  order: 'Order',
  family: 'Family',
  genus: 'Genus',
};

const CHILD_RANK_PLURAL: Record<BotanicalRank, string> = {
  kingdom: 'kingdoms',
  phylum: 'phyla',
  subphylum: 'divisions',
  class: 'classes',
  order: 'orders',
  family: 'families',
  genus: 'genera',
};

const PAGE_SIZE = 18;

function formatSpeciesCount(n?: number): string | null {
  if (typeof n !== 'number' || n <= 0) return null;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(0)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

export function BotanicalTaxonomyTree({
  selectedTaxon,
  onSelectTaxon,
}: BotanicalTaxonomyTreeProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [branchMap, setBranchMap] = useState<Record<number, BranchState>>({});

  const isFiltered = selectedTaxon.id !== PLANTAE_ROOT_TAXON.id;

  const loadChildrenPage = (node: BotanicalTaxonNode, page: number) => {
    if (!node.childRank) return;
    const childRank = node.childRank;

    setBranchMap((prev) => {
      const existing = prev[node.id];
      return {
        ...prev,
        [node.id]: {
          items: existing?.items ?? [],
          total: existing?.total ?? 0,
          page: existing?.page ?? 0,
          hasMore: existing?.hasMore ?? false,
          loading: true,
          error: undefined,
        },
      };
    });

    fetchBotanicalChildren(node.id, childRank, {
      parentName: node.name,
      page,
      perPage: PAGE_SIZE,
    })
      .then((res) => {
        setBranchMap((prev) => {
          const existing = prev[node.id]?.items ?? [];
          const seen = new Set(existing.map((x) => x.id));
          const merged = page === 1 ? res.items : [...existing];
          if (page > 1) {
            for (const item of res.items) {
              if (!seen.has(item.id)) merged.push(item);
            }
          }
          return {
            ...prev,
            [node.id]: {
              items: merged,
              total: res.total,
              page,
              hasMore: res.hasMore,
              loading: false,
            },
          };
        });
      })
      .catch(() => {
        setBranchMap((prev) => ({
          ...prev,
          [node.id]: {
            items: prev[node.id]?.items ?? [],
            total: prev[node.id]?.total ?? 0,
            page: prev[node.id]?.page ?? 0,
            hasMore: prev[node.id]?.hasMore ?? false,
            loading: false,
            error: 'Could not load sub-taxa',
          },
        }));
      });
  };

  const handleToggleExpand = (node: BotanicalTaxonNode) => {
    if (!node.childRank) return;

    const willExpand = !expandedIds.has(node.id);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (willExpand) next.add(node.id);
      else next.delete(node.id);
      return next;
    });

    const existing = branchMap[node.id];
    if (willExpand && (!existing || (existing.items.length === 0 && !existing.loading))) {
      loadChildrenPage(node, 1);
    }
  };

  const renderNode = (node: BotanicalTaxonNode, depth: number) => {
    const canExpand = node.childRank !== null;
    const isExpanded = expandedIds.has(node.id);
    const isSelected = selectedTaxon.id === node.id;
    const branch = branchMap[node.id];
    const showLatin = node.commonName.toLowerCase() !== node.name.toLowerCase();
    const remaining = branch ? Math.max(0, branch.total - branch.items.length) : 0;

    return (
      <li key={node.id} className="tax-tree-item">
        <div className={`tax-node-row ${isSelected ? 'is-selected' : ''}`}>
          {canExpand ? (
            <button
              type="button"
              className="tax-expand-btn"
              onClick={() => handleToggleExpand(node)}
              aria-expanded={isExpanded}
              aria-label={
                isExpanded
                  ? `Collapse ${node.commonName}`
                  : `Expand ${node.commonName} (${CHILD_RANK_PLURAL[node.childRank!]})`
              }
            >
              {branch?.loading && branch.items.length === 0 ? (
                <Loader2 size={11} className="loader-spin" />
              ) : isExpanded ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronRight size={12} />
              )}
            </button>
          ) : (
            <span className="tax-leaf-dot" aria-hidden="true" />
          )}

          <button
            type="button"
            className="tax-node-btn"
            onClick={() => onSelectTaxon(node)}
            title={`${node.commonName}${showLatin ? ` (${node.name})` : ''} · ${RANK_LABELS[node.rank]}${
              node.speciesCount ? ` · ${node.speciesCount.toLocaleString()} species` : ''
            }`}
            aria-pressed={isSelected}
          >
            <span className="tax-node-common">{node.commonName}</span>
            {showLatin && <em className="tax-node-latin">{node.name}</em>}
          </button>

          {formatSpeciesCount(node.speciesCount) && (
            <span
              className="tax-node-count"
              title={`${node.speciesCount!.toLocaleString()} plant species`}
            >
              {formatSpeciesCount(node.speciesCount)}
            </span>
          )}
        </div>

        {canExpand && isExpanded && (
          <ul className="tax-tree-children" data-depth={Math.min(depth + 1, 5)}>
            {branch?.loading && branch.items.length === 0 ? (
              <li className="tax-tree-status">
                <Loader2 size={11} className="loader-spin" />
                <span>Loading {CHILD_RANK_PLURAL[node.childRank!]}…</span>
              </li>
            ) : branch?.error && branch.items.length === 0 ? (
              <li className="tax-tree-status tax-tree-status--error">
                <span>{branch.error}</span>
                <button
                  type="button"
                  className="tax-inline-link"
                  onClick={() => loadChildrenPage(node, 1)}
                >
                  Retry
                </button>
              </li>
            ) : branch && branch.items.length === 0 && !branch.loading ? (
              <li className="tax-tree-status">No sub-taxa listed</li>
            ) : (
              <>
                {branch?.items.map((child) => renderNode(child, depth + 1))}
                {branch?.hasMore && (
                  <li className="tax-tree-more-wrap">
                    <button
                      type="button"
                      className="tax-tree-more-btn"
                      onClick={() => loadChildrenPage(node, branch.page + 1)}
                      disabled={branch.loading}
                    >
                      {branch.loading ? (
                        <>
                          <Loader2 size={10} className="loader-spin" />
                          <span>Loading…</span>
                        </>
                      ) : (
                        <span>
                          Show more {CHILD_RANK_PLURAL[node.childRank!]}
                          {remaining > 0 ? ` (${remaining})` : ''}
                        </span>
                      )}
                    </button>
                  </li>
                )}
              </>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className={`taxonomy-picker ${isOpen ? 'is-open' : ''}`}>
      <div className="taxonomy-trigger-row">
        <button
          type="button"
          id="taxonomy-tree-toggle"
          className={`taxonomy-trigger-btn ${isFiltered ? 'is-filtered' : ''}`}
          onClick={() => setIsOpen((v) => !v)}
          aria-expanded={isOpen}
          aria-controls="botanical-taxonomy-tree"
        >
          <span className="taxonomy-trigger-btn__left">
            {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <GitBranch size={12} className="taxonomy-trigger-btn__icon" aria-hidden="true" />
            <span className="taxonomy-trigger-btn__label">
              {isFiltered ? selectedTaxon.commonName : 'Plant Taxonomy'}
            </span>
            {isFiltered &&
              selectedTaxon.commonName.toLowerCase() !== selectedTaxon.name.toLowerCase() && (
                <em className="taxonomy-trigger-btn__latin">{selectedTaxon.name}</em>
              )}
          </span>
          <span className="taxonomy-trigger-btn__meta">
            {isFiltered
              ? formatSpeciesCount(selectedTaxon.speciesCount) ?? (isOpen ? 'Hide' : 'Browse')
              : isOpen
                ? 'Hide'
                : 'Browse'}
          </span>
        </button>

        {isFiltered && (
          <button
            type="button"
            className="taxonomy-clear-btn"
            onClick={() => onSelectTaxon(PLANTAE_ROOT_TAXON)}
            title="Reset to all plants (Plantae)"
            aria-label="Reset plant taxonomy filter"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id="botanical-taxonomy-tree"
          className="taxonomy-tree-panel"
          role="tree"
          aria-label="Official botanical taxonomy tree"
        >
          <ul className="tax-tree-root">
            <li className="tax-tree-item">
              <div
                className={`tax-node-row tax-node-row--root ${!isFiltered ? 'is-selected' : ''}`}
              >
                <span className="tax-leaf-dot" aria-hidden="true" />
                <button
                  type="button"
                  className="tax-node-btn"
                  onClick={() => onSelectTaxon(PLANTAE_ROOT_TAXON)}
                  title={`All Plants (Plantae) · ${PLANTAE_ROOT_TAXON.speciesCount?.toLocaleString()} species`}
                  aria-pressed={!isFiltered}
                >
                  <span className="tax-node-common">All Plants</span>
                  <em className="tax-node-latin">Plantae</em>
                </button>
                <span className="tax-node-count">
                  {formatSpeciesCount(PLANTAE_ROOT_TAXON.speciesCount)}
                </span>
              </div>
            </li>
            {LAND_PLANT_DIVISIONS.map((div) => renderNode(div, 0))}
          </ul>
        </div>
      )}
    </div>
  );
}
