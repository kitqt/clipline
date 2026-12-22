import type { ReactNode } from 'react'
import { CaretDown, DownloadSimple, FolderOpen, FunnelSimple, GridFour, GridNine, ListBullets, SidebarSimple, SquaresFour } from '@phosphor-icons/react'
import { useMenu, usePopover } from '@/components/Menu'
import { Button, IconButton, PageHead, SearchField, Select } from '@/components/ui'
import { FilterPanel } from './FilterPanel'
import type { Look, Size } from './useView'
import type { Drops } from './useDrops'
import type { Filters, Sort } from './view'

const SORTS: { value: Sort; label: string }[] = [
  { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'largest', label: 'Largest first' },
  { value: 'longest', label: 'Longest first' }, { value: 'name', label: 'Name' },
]
const SIZES: { value: Size; label: string; icon: ReactNode }[] = [
  { value: 'l', label: 'Large pictures', icon: <SquaresFour /> },
  { value: 'm', label: 'Medium pictures', icon: <GridFour /> },
  { value: 's', label: 'Small pictures', icon: <GridNine /> },
  { value: 'list', label: 'List', icon: <ListBullets /> },
]

export function Head({ title, count, sideShown, onSide, drops }: { title: string; count: string; sideShown: boolean; onSide: () => void; drops: Drops }) {
  return (
    <div className="lib-head">
      <IconButton
        label={sideShown ? 'Hide the list' : 'Show places and collections'} aria-expanded={sideShown} icon={<SidebarSimple />} onClick={onSide}
        // Dragging clips to a collection has to work while the list is put away.
        onDragEnter={() => !sideShown && onSide()}
      />
      <PageHead title={title}>
        <span className="lib-count" role="status">{count}</span>
        <ImportButton drops={drops} />
      </PageHead>
    </div>
  )
}

function ImportButton({ drops: { importing, bringIn, rescan } }: { drops: Drops }) {
  const { open, menu, isOpen } = useMenu('More ways to import', () => [
    { label: 'Choose videos…', icon: <DownloadSimple />, onSelect: () => bringIn(null) },
    { label: 'Look for new files in the folder', icon: <FolderOpen />, onSelect: rescan },
  ], 'end')
  return (
    <div className="split">
      <Button icon={<DownloadSimple />} disabled={importing} data-tip="Add videos from this computer. You can also drop them here" onClick={() => bringIn(null)}>
        {importing ? 'Importing…' : 'Import'}
      </Button>
      <button type="button" className="btn split-more" aria-label="More ways to import" aria-haspopup="menu" aria-expanded={isOpen} disabled={importing} onClick={open}>
        <CaretDown weight="bold" />
      </button>
      {menu}
    </div>
  )
}

export function Toolbar({ search, onSearch, filters, onFilters, limitBytes, look, onLook }: {
  search: string
  onSearch: (text: string) => void
  filters: Filters
  onFilters: (filters: Filters) => void
  limitBytes: number
  look: Look
  onLook: (patch: Partial<Look>) => void
}) {
  const { open, isOpen, popover } = usePopover('Filters', () => <FilterPanel filters={filters} limitBytes={limitBytes} onChange={onFilters} />)
  const on = filters.kinds.length + [filters.date, filters.length, filters.size].filter(Boolean).length
  return (
    <div className="lib-toolbar" role="toolbar" aria-label="Find and arrange clips">
      <SearchField label="Search clips and apps" value={search} onChange={onSearch} />
      <Button icon={<FunnelSimple />} aria-haspopup="dialog" aria-expanded={isOpen} onClick={open}>
        Filters
        {on > 0 && <span className="lib-on">{on}</span>}
      </Button>
      {popover}
      <div className="lib-gap" />
      <Select label="Sort" value={look.sort} options={SORTS} onChange={(sort) => onLook({ sort })} />
      <div className="segmented lib-sizes" role="radiogroup" aria-label="Show as">
        {SIZES.map(({ value, label, icon }) => (
          <button key={value} type="button" role="radio" aria-checked={look.size === value} aria-label={label} data-tip={label} onClick={() => onLook({ size: value })}>
            {icon}
          </button>
        ))}
      </div>
    </div>
  )
}
