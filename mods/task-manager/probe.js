// The program each machine runs once per reading, in Perl because macOS and Linux both have it.
//
// A process that lives two seconds is gone before the next reading, so watching live processes misses
// most of what a test run costs. The kernel adds a finished process's CPU time to its parent, and this
// reads that sum too: from /proc on Linux, from proc_pid_rusage on macOS (syscall 336, call 9; ps can't show it).
//
// Of each environment only HC_TERMINAL_ID leaves the script: it says which terminal a process belongs to.
// Lines, tab-separated:
//   m  cores  memory  now
//   p  pid  ppid  start  own CPU s  finished children's CPU s  memory  state  terminal  command
export const PROBE = String.raw`
use strict; use warnings; no warnings "portable"; use Time::HiRes ();
sub row { my @r = @_; for (@r) { $_ = "" unless defined; s/[\t\r\n]+/ /g } print join("\t", @r), "\n" }

if ($^O eq "darwin") {
  my ($tb, $cores, $mem) = split /\n/, qx(sysctl -n hw.tbfrequency hw.ncpu hw.memsize);
  open(my $ps, "-|", "ps", "-Axww", "-o", "pid=,ppid=,uid=,rss=,state=,time=,command=") or die "ps: $!";
  my (%p, @order);
  while (<$ps>) {
    chomp;
    my ($pid, $ppid, $uid, $rss, $state, $time, $cmd) = /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/ or next;
    next if $pid == $$ || $ppid == $$;
    my $s = 0; $s = $s * 60 + $_ for split /:/, $time;
    $p{$pid} = { pid => $pid, ppid => $ppid, mine => $uid == $<, rss => $rss * 1024, state => substr($state, 0, 1), self => $s, cmd => $cmd };
    push @order, $pid;
  }
  close $ps;
  my $now = Time::HiRes::time();
  for my $q (values %p) {
    next unless $q->{mine};
    my $b = "\0" x 512;
    next if syscall(336, 9, $q->{pid} + 0, 1, 0, $b, 512) < 0;
    my @r = unpack("x16Q12", $b);
    @$q{qw(self child mem start)} = (($r[0] + $r[1]) / $tb, ($r[10] + $r[11]) / $tb, $r[7], $r[8]);
  }
  # Whose environment to look at: what runs under herdr-core's terminal holder, and processes that lost their parent.
  my (%kids, @ask);
  push @{ $kids{$_->{ppid}} }, $_->{pid} for values %p;
  my @walk = grep { $p{$_}{mine} && $p{$_}{cmd} =~ /herdr-core hold/ } @order;
  while (@walk) { my $k = $kids{shift @walk} or next; push @ask, @$k; push @walk, @$k }
  push @ask, grep { $p{$_}{ppid} == 1 && $p{$_}{mine} && $p{$_}{cmd} !~ m{^/(System|Applications|Library|usr/libexec|usr/sbin)/} } @order;
  if (@ask) {
    open(my $e, "-|", "ps", "-Eww", "-o", "pid=,command=", "-p", join(",", @ask)) or die "ps: $!";
    while (<$e>) { $p{$1}{term} = $2 if /^\s*(\d+)\s.*\sHC_TERMINAL_ID=(\w+)(?:\s|$)/ && $p{$1} }
    close $e;
  }
  # macOS hides the environment of its own shells, so herdr-core's record says which one is which terminal.
  if (open(my $j, "<", ($ENV{XDG_STATE_HOME} || "$ENV{HOME}/.local/state") . "/herdr-core/default/terminals.json")) {
    local $/;
    for (split /"address":"/, <$j> // "") {
      my ($t) = /^(\w+)"/ or next;
      my ($pid) = /"pid":(\d+)/ or next;
      my $q = $p{$pid} or next;
      $q->{term} //= $t if ($p{$q->{ppid}}{cmd} // "") =~ /herdr-core hold/;
    }
  }
  row("m", $cores, $mem, $now);
  row("p", @$_{qw(pid ppid start self child)}, $_->{mem} // $_->{rss}, $_->{state}, $_->{term}, substr($_->{cmd}, 0, 240)) for @p{@order};
} else {
  require POSIX;
  my ($hz, $page) = (POSIX::sysconf(POSIX::_SC_CLK_TCK()), POSIX::sysconf(POSIX::_SC_PAGESIZE()));
  my $slurp = sub { local $/; open(my $f, "<", $_[0]) or return ""; my $t = <$f>; defined $t ? $t : "" };
  my ($cores) = $slurp->("/sys/fs/cgroup/cpu.max") =~ /^(\d+) (\d+)/ ? ($1 / $2) : ();
  if (!$cores) { $cores = () = $slurp->("/proc/cpuinfo") =~ /^processor\s*:/mg }
  my $mem = $slurp->("/proc/meminfo") =~ /^MemTotal:\s+(\d+)/m ? $1 * 1024 : 0;
  my $max = $slurp->("/sys/fs/cgroup/memory.max");
  $mem = $1 if $max =~ /^(\d+)/ && (!$mem || $1 < $mem);
  opendir(my $d, "/proc") or die "/proc: $!";
  my @pids = grep { /^\d+$/ && $_ != $$ } readdir $d;
  row("m", $cores || 1, $mem, Time::HiRes::time());
  for my $pid (@pids) {
    my ($comm, $rest) = $slurp->("/proc/$pid/stat") =~ /^\d+ \((.*)\) (.*)$/s or next;
    my @f = split / /, $rest;
    my $cmd = $slurp->("/proc/$pid/cmdline");
    $cmd =~ tr/\0/ /; $cmd =~ s/\s+$//;
    my ($res, $shared) = (split / /, $slurp->("/proc/$pid/statm"))[1, 2];
    my ($term) = $slurp->("/proc/$pid/environ") =~ /(?:^|\0)HC_TERMINAL_ID=(\w+)/;
    row("p", $pid, $f[1], $f[19], ($f[11] + $f[12]) / $hz, ($f[13] + $f[14]) / $hz,
      (($res || 0) - ($shared || 0)) * $page, $f[0], $term, substr(length $cmd ? $cmd : "[$comm]", 0, 240));
  }
}
`;
