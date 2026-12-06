// Distances between closed triangles, including edge/face crossings, in metres.
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <vector>

namespace {
using Vec = std::array<double, 3>;
using Indices = std::array<int, 3>;
using Face = std::array<Vec, 3>;
Vec operator+(Vec a, Vec b) { return {a[0]+b[0], a[1]+b[1], a[2]+b[2]}; }
Vec operator-(Vec a, Vec b) { return {a[0]-b[0], a[1]-b[1], a[2]-b[2]}; }
Vec operator*(Vec a, double s) { return {a[0]*s, a[1]*s, a[2]*s}; }
double dot(Vec a, Vec b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
double squared(Vec v) { return dot(v, v); }
Vec cross(Vec a, Vec b) {
    return {a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]};
}
double unit(double t) { return std::clamp(t, 0., 1.); }

double segmentDistance(Vec p, Vec u, Vec q, Vec v) {
    const Vec r = p-q;
    const double a = squared(u), b = dot(u,v), c = squared(v);
    const double d = dot(u,r), e = dot(v,r), det = squared(cross(u,v));
    double s = det > 0 ? unit((b*e-c*d)/det) : 0;
    const double t = c > 0 ? unit((b*s+e)/c) : 0;
    s = a > 0 ? unit((b*t-d)/a) : 0;
    return squared(r+u*s-v*t);
}

bool insideProjection(Vec p, const Face& face, Vec n) {
    for (int i=0; i<3; i++) {
        if (dot(cross(face[(i+1)%3]-face[i], p-face[i]),n) < 0) return false;
    }
    return true;
}

// Edge/edge distances account for coplanar crossings and boundary contacts.
double faceDistance(const Face& a, const Face& b, double best) {
    for (int side=0; side<2; side++) {
        const Face& source = side ? b : a;
        const Face& target = side ? a : b;
        Vec n = cross(target[1]-target[0],target[2]-target[0]);
        const double norm = squared(n);
        if (norm == 0) continue;
        const double d0=dot(n,source[0]-target[0]), d1=dot(n,source[1]-target[0]);
        const double d2=dot(n,source[2]-target[0]);
        const double separation=std::max(std::min({d0,d1,d2}), -std::max({d0,d1,d2}));
        if (separation>0 && separation*separation>=best*norm) return best;
        for (int i=0; i<3; i++) {
            const Vec p = source[i], q = source[(i+1)%3];
            const double h = dot(n,p-target[0]), k = dot(n,q-target[0]);
            if ((h<0 && k>0) || (h>0 && k<0)) {
                if (insideProjection(p+(q-p)*(h/(h-k)),target,n)) return 0.;
            }
            const double d = h*h/norm;
            if (d < best && insideProjection(p,target,n)) best = d;
        }
    }
    for (int i=0; i<3; i++) for (int j=0; j<3; j++) {
        best = std::min(best, segmentDistance(a[i],a[(i+1)%3]-a[i],b[j],b[(j+1)%3]-b[j]));
    }
    return best;
}

struct Box {
    Vec lo, hi;
    void include(Vec p) {
        for (int i=0; i<3; i++) {
            lo[i]=std::min(lo[i],p[i]);
            hi[i]=std::max(hi[i],p[i]);
        }
    }
    double gap(const Box& other) const {
        double total=0;
        for (int i=0; i<3; i++) {
            const double v=std::max({0., lo[i]-other.hi[i],other.lo[i]-hi[i]});
            total+=v*v;
        }
        return total;
    }
};

struct Node {
    Box box;
    int begin,end,left,right;
    bool leaf() const { return left < 0; }
};

struct Mesh {
    const Vec* points;
    std::vector<Indices> faces;
    std::vector<Node> nodes;
    std::array<double,12> pose{1,0,0,0,0,1,0,0,0,0,1,0};
    int epoch=0;
    mutable std::vector<int> stamps;
    mutable std::vector<Box> posed;
    Mesh(const Vec* p,const Indices* f,int n): points(p),faces(f,f+n) {
        nodes.reserve(n);
        build(0,n);
        stamps.resize(nodes.size(),-1);
        posed.resize(nodes.size());
    }
    int build(int begin,int end) {
        const int id=nodes.size();
        nodes.push_back({{points[faces[begin][0]],points[faces[begin][0]]},begin,end,-1,-1});
        for (int f=begin; f<end; f++) for (int v:faces[f]) nodes[id].box.include(points[v]);
        if (end-begin > 3) {
            const Vec span=nodes[id].box.hi-nodes[id].box.lo;
            const int axis=std::max_element(span.begin(),span.end())-span.begin();
            const auto center=[&](Indices f){return points[f[0]][axis]+points[f[1]][axis]+points[f[2]][axis];};
            const int mid=(begin+end)/2;
            std::nth_element(faces.begin()+begin,faces.begin()+mid,faces.begin()+end,
                             [&](Indices a,Indices b){return center(a)<center(b);});
            const int left=build(begin,mid),right=build(mid,end);
            nodes[id].left=left;
            nodes[id].right=right;
        }
        return id;
    }
    Vec transform(Vec v) const {
        Vec out;
        for (int i=0;i<3;i++) out[i]=v[0]*pose[i*4]+v[1]*pose[i*4+1]+v[2]*pose[i*4+2]+pose[i*4+3];
        return out;
    }
    const Box& bounds(int index) const {
        const Box& box=nodes[index].box;
        if (epoch==0) return box;
        if (stamps[index]!=epoch) {
            const Vec centre=transform((box.hi+box.lo)*.5), local=(box.hi-box.lo)*.5;
            Vec extent;
            for (int i=0;i<3;i++) {
                extent[i]=std::abs(pose[i*4])*local[0]+std::abs(pose[i*4+1])*local[1]+std::abs(pose[i*4+2])*local[2]+1e-12;
            }
            posed[index]={centre-extent,centre+extent};
            stamps[index]=epoch;
        }
        return posed[index];
    }
    void refit(const Vec* p) {
        points=p;
        for (auto it=nodes.rbegin(); it!=nodes.rend(); ++it) {
            Node& n=*it;
            if (n.leaf()) {
                const Vec first=p[faces[n.begin][0]];
                n.box={first,first};
                for (int i=n.begin; i<n.end; i++) for (int v:faces[i]) n.box.include(p[v]);
            } else {
                n.box=nodes[n.left].box;
                n.box.include(nodes[n.right].box.lo);
                n.box.include(nodes[n.right].box.hi);
            }
        }
    }
    Face triangle(int i) const {
        const Indices f=faces[i];
        if (epoch==0) return {points[f[0]],points[f[1]],points[f[2]]};
        return {transform(points[f[0]]),transform(points[f[1]]),transform(points[f[2]])};
    }
};

void visit(const Mesh& a,int ia,const Mesh& b,int ib,double& best) {
    const Node& na=a.nodes[ia];
    const Node& nb=b.nodes[ib];
    if (a.bounds(ia).gap(b.bounds(ib))>=best) return;
    if (na.leaf() && nb.leaf()) {
        for (int i=na.begin;i<na.end;i++) for (int j=nb.begin;j<nb.end;j++) {
            best=faceDistance(a.triangle(i),b.triangle(j),best);
            if (best<=1e-22) { best=0; return; }
        }
    } else if (nb.leaf() || (!na.leaf() && na.end-na.begin>=nb.end-nb.begin)) {
        int near=na.left,far=na.right;
        if (a.bounds(near).gap(b.bounds(ib))>a.bounds(far).gap(b.bounds(ib))) std::swap(near,far);
        visit(a,near,b,ib,best);
        visit(a,far,b,ib,best);
    } else {
        visit(b,ib,a,ia,best);
    }
}
void ray(const Mesh& mesh, int index, Vec origin, Vec direction, double& nearest, double* facing=nullptr) {
    const Box& bounds=mesh.bounds(index);
    double near=0., far=nearest;
    for (int i=0; i<3; i++) {
        if (std::abs(direction[i]) < 1e-15) {
            if (origin[i] < bounds.lo[i]-1e-12 || origin[i] > bounds.hi[i]+1e-12) return;
            continue;
        }
        double first=(bounds.lo[i]-origin[i])/direction[i], last=(bounds.hi[i]-origin[i])/direction[i];
        if (first>last) std::swap(first,last);
        near=std::max(near,first);
        far=std::min(far,last);
        if (near>far+1e-12) return;
    }
    const Node& node=mesh.nodes[index];
    if (!node.leaf()) {
        ray(mesh,node.left,origin,direction,nearest,facing);
        ray(mesh,node.right,origin,direction,nearest,facing);
        return;
    }
    for (int i=node.begin; i<node.end; i++) {
        const Face tri=mesh.triangle(i);
        const Vec a=tri[1]-tri[0], b=tri[2]-tri[0], p=cross(direction,b);
        const double det=dot(a,p);
        if (std::abs(det)<1e-18) continue;
        const Vec offset=origin-tri[0], q=cross(offset,a);
        const double u=dot(offset,p)/det, v=dot(direction,q)/det;
        if (u < -1e-10 || v < -1e-10 || u+v > 1.+1e-10) continue;
        const double d=dot(b,q)/det;
        if (d>=0. && d<nearest) {
            nearest=d;
            if(facing) *facing=dot(cross(a,b),direction);
        }
    }
}

}

extern "C" {
void* mesh_new(const Vec* p,const Indices* f,int n) { return new Mesh(p,f,n); }
void armour_depth(const Mesh* mesh, const Vec* points, int count, const Vec* up, double reach, double* result) {
    for (int i=0; i<count; i++) {
        double nearest=std::numeric_limits<double>::infinity();
        ray(*mesh,0,points[i]+*up * reach,*up * -1.,nearest);
        result[i]=reach-nearest;
    }
}
void height_raster(const Mesh* mesh, double x0, double z0, double step, int nx, int nz,
                   double* envelope) {
    std::vector<double> image(nx*nz, -std::numeric_limits<double>::infinity());
    for (int i=0; i<int(mesh->faces.size()); ++i) {
        const Face f=mesh->triangle(i);
        const Vec a=f[1]-f[0], b=f[2]-f[0];
        const double det=a[0]*b[2]-a[2]*b[0];
        if (std::abs(det)<1e-18) continue;
        int x1=std::max(0, int(std::ceil((std::min({f[0][0],f[1][0],f[2][0]})-x0)/step)));
        int x2=std::min(nx-1, int(std::floor((std::max({f[0][0],f[1][0],f[2][0]})-x0)/step)));
        int z1=std::max(0, int(std::ceil((std::min({f[0][2],f[1][2],f[2][2]})-z0)/step)));
        int z2=std::min(nz-1, int(std::floor((std::max({f[0][2],f[1][2],f[2][2]})-z0)/step)));
        for (int z=z1; z<=z2; ++z) {
            const double dz=z0+z*step-f[0][2];
            for (int x=x1; x<=x2; ++x) {
                const double dx=x0+x*step-f[0][0];
                const double u=(dx*b[2]-dz*b[0])/det, v=(a[0]*dz-a[2]*dx)/det;
                if (std::min({u,v,1-u-v}) >= -1e-10) {
                    double y=f[0][1]+u*a[1]+v*b[1];
                    image[z*nx+x]=std::max(image[z*nx+x],y);
                }
            }
        }
    }
    for (int i=0; i<nx*nz; ++i) {
        if (std::isfinite(image[i])) envelope[i]=std::min(envelope[i],image[i]);
    }
}
void armour_voxels(const Mesh* mesh, const Vec* low, double step, const Indices* shape,
                   unsigned char* occupied) {
    const Vec lo=*low;
    const Indices dims=*shape;
    for (int i=0; i<int(mesh->faces.size()); ++i) {
        Face f=mesh->triangle(i);
        int first[3],last[3];
        bool outside=false;
        for (int k=0;k<3;++k) {
            first[k]=std::max(0,int(std::floor((std::min({f[0][k],f[1][k],f[2][k]})-lo[k])/step)));
            last[k]=std::min(dims[k]-1,int(std::floor((std::max({f[0][k],f[1][k],f[2][k]})-lo[k])/step)));
            outside|= first[k]>last[k];
        }
        if(outside) continue;
        Vec n=cross(f[1]-f[0],f[2]-f[0]);
        int major=0;
        for(int k=1;k<3;++k) if(std::abs(n[k])>std::abs(n[major])) major=k;
        if(std::abs(n[major])<1e-22) continue;
        int u=(major+1)%3,v=(major+2)%3;
        const double sign=n[major]>0?1.:-1.;
        double nu[3],nv[3],bias[3];
        for(int j=0;j<3;++j) {
            Vec edge=f[(j+1)%3]-f[j];
            nu[j]=-sign*edge[v]; nv[j]=sign*edge[u];
            // An interval test against the whole projected voxel keeps edge-on slivers.
            bias[j]=-nu[j]*f[j][u]-nv[j]*f[j][v]+.5*step*(std::abs(nu[j])+std::abs(nv[j]))+1e-14;
        }
        double du=-n[u]/n[major],dv=-n[v]/n[major];
        double extent=.5*step*(std::abs(du)+std::abs(dv))+1e-12;
        Indices pos;
        for(pos[u]=first[u];pos[u]<=last[u];++pos[u]) {
            double x=lo[u]+(pos[u]+.5)*step;
            for(pos[v]=first[v];pos[v]<=last[v];++pos[v]) {
                double y=lo[v]+(pos[v]+.5)*step;
                if(nu[0]*x+nv[0]*y+bias[0]<0 || nu[1]*x+nv[1]*y+bias[1]<0 || nu[2]*x+nv[2]*y+bias[2]<0) continue;
                double h=f[0][major]+du*(x-f[0][u])+dv*(y-f[0][v]);
                int from=std::max(first[major],int(std::floor((h-extent-lo[major])/step)));
                int to=std::min(last[major],int(std::floor((h+extent-lo[major])/step)));
                for(pos[major]=from;pos[major]<=to;++pos[major])
                    occupied[(pos[0]*dims[1]+pos[1])*dims[2]+pos[2]]=1;
            }
        }
    }
}
void rest_interior(const Mesh* mesh, const Vec* low, double step, const Indices* shape, unsigned char* inside) {
    const Vec lo=*low;
    const auto [nx,ny,nz]=*shape;
    std::vector<short> events(nx*ny*nz,0);
    for(int i=0;i<int(mesh->faces.size());++i) {
        const Face f=mesh->triangle(i);
        const Vec a=f[1]-f[0],b=f[2]-f[0];
        const double det=a[0]*b[2]-a[2]*b[0];
        if(std::abs(det)<1e-16) continue;
        const double x0=lo[0]+step*.5,z0=lo[2]+step*.5;
        int x1=std::max(0,int(std::ceil((std::min({f[0][0],f[1][0],f[2][0]})-x0)/step)));
        int x2=std::min(nx-1,int(std::floor((std::max({f[0][0],f[1][0],f[2][0]})-x0)/step)));
        int z1=std::max(0,int(std::ceil((std::min({f[0][2],f[1][2],f[2][2]})-z0)/step)));
        int z2=std::min(nz-1,int(std::floor((std::max({f[0][2],f[1][2],f[2][2]})-z0)/step)));
        for(int x=x1;x<=x2;++x) for(int z=z1;z<=z2;++z) {
            double dx=x0+x*step-f[0][0],dz=z0+z*step-f[0][2];
            double u=(dx*b[2]-dz*b[0])/det,v=(a[0]*dz-a[2]*dx)/det;
            if(std::min({u,v,1-u-v}) < -1e-12) continue;
            double h=f[0][1]+u*a[1]+v*b[1];
            int y=std::max(0,int(std::ceil((h-lo[1])/step-.5)));
            if(y<ny) events[(x*ny+y)*nz+z]+= det>0?1:-1;
        }
    }
    for(int x=0;x<nx;++x) for(int z=0;z<nz;++z) {
        int winding=0;
        for(int y=0;y<ny;++y) {
            int k=(x*ny+y)*nz+z;
            winding+=events[k]; inside[k]=winding>0;
        }
    }
}
int inside_witness(const Mesh* mesh, const Vec* point,const Vec* up) {
    double nearest=std::numeric_limits<double>::infinity(), facing=0;
    ray(*mesh,0,*point,*up,nearest,&facing);
    return facing>0 ? 1:0;
}
void mesh_free(Mesh* m) { delete m; }
void mesh_pose(Mesh* m,const double* pose) { std::copy(pose,pose+12,m->pose.begin()); ++m->epoch; }
void mesh_move(Mesh* m,const Vec* p) { m->refit(p); }
double mesh_distance(const Mesh* a,const Mesh* b,double limit) {
    double best=limit*limit;
    visit(*a,0,*b,0,best);
    return std::sqrt(best);
}
}
